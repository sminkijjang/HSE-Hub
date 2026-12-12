#!/usr/bin/env python3
"""브리핑 데이터 v3(신규 13필드) 마이그레이션 — DRY-RUN 전용 스크립트.

원칙
- 입력 `data/hseData.json`(schemaVersion 2, main 원본)은 **읽기만** 한다. 절대 덮어쓰지 않는다.
- 결과는 `--out` 으로 준 별도 파일에만 쓴다(기본: 쓰지 않음).
- 기존 12필드(`id·date·category·status·title·summary·core·target·action·tags·source·top`)는
  값도 키 순서도 바꾸지 않고, 신규 13필드를 **뒤에 덧붙이기만** 한다(스크립트가 직접 assert).
- 날짜는 매핑표(승인된 안 4)에 있는 값만 쓴다. **추측·생성하지 않는다.**

신규 13필드(순서 고정)
    section, docType, stage, effectiveFrom, effectiveKind, effectiveCertainty,
    effectiveBasis, effectivePrecision, effectiveStages, needsReview,
    accidentId, accidentGroupId, relatedBriefingIds

`effectiveKind` / `effectiveCertainty` — 두 축으로 분리
    effectiveKind (날짜의 **종류**)
        시행일          : 규범(법령·시행령·시행규칙·고시·최종규칙) 자체의 효력 발생일
        적용일          : 규범은 이미 시행 중이고, 그 날부터 특정 조항·대상·범위에 의무가 적용되는 날
                          (조항별 적용, 경과조치 종료 후 의무 적용, 과태료·취급기준 적용 개시)
        신고·제출 마감일 : 신고·제출·공시 등 행정 절차의 기한일
        개정안 목표일    : 아직 공포·확정되지 않은 개정안·예고안이 밝힌 시행(적용) 목표일
        null            : effectiveFrom 이 없는 경우
    effectiveCertainty (그 날짜가 **확정된 의무인가**)
        confirmed : 공포·확정된 규범의 날짜, 또는 확정된 법률이 정한 이행 기한
        planned   : 확정된 정부 계획·가이드에 따른 이행 목표일(법적 구속력은 후속 입법에 따름)
        proposed  : 개정안·입법예고안·행정예고안·잠정합의에 적힌 예정일(확정 전)
        null      : effectiveFrom 이 없는 경우

`effectiveCertainty` 기본값은 `effectiveBasis` 에서 기계적으로 파생하고, 원문이 확정 근거를
명시한 항목만 `CERTAINTY_OVERRIDES` 에 근거 인용과 함께 예외로 둔다(리포트에 표로 노출).
`effectiveKind`(날짜 종류)는 문장마다 다르므로 기계 파생하지 않고, 19건 전수를
`DATE_KIND_BY_ID` 에 원문 근거와 함께 명시한다(표에 없으면 중단 — 추측 금지).

사용 예
    python3 scripts/migrate_briefing_v3.py \
        --data deliverables/2026-12-12-briefing-v3-dryrun/backup/hseData.ea73177.v2.json \
        --mapping deliverables/2026-12-12-design-handoff/briefings-114-안4-매핑.json \
        --out data/hseData.json --report /tmp/items-v3.json
"""
from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path

NEW_FIELD_ORDER = [
    "section", "docType", "stage",
    "effectiveFrom", "effectiveKind", "effectiveCertainty", "effectiveBasis",
    "effectivePrecision", "effectiveStages", "needsReview", "accidentId",
    "accidentGroupId", "relatedBriefingIds",
]
ORIGINAL_FIELDS = [
    "id", "date", "category", "status", "title", "summary", "core",
    "target", "action", "tags", "source", "top",
]
TAXONOMY_VERSION = "2026-12-12.6"

# effectiveBasis → effectiveCertainty 기본 파생 규칙
BASIS_TO_CERTAINTY = {
    "법령·고시": "confirmed",
    "계획·가이드": "planned",
    "개정안·잠정합의": "proposed",
}

DATE_KINDS = ("시행일", "적용일", "신고·제출 마감일", "개정안 목표일")
CERTAINTIES = ("confirmed", "planned", "proposed")

# ── effectiveCertainty 예외 ────────────────────────────────────────────
# 원문이 '이미 확정된 근거'를 명시한 항목 (근거 문장은 데이터의 core/summary 원문 인용)
CERTAINTY_OVERRIDES = {
    "20261209-2": {
        "certainty": "confirmed",
        "why": (
            "시행일이 하위법령(안)이 아니라 공포된 법률 부칙에서 온다. 원문: "
            "「법률 개정(법률 제22122호, 2026.10.27.)의 시행일은 안전한일터위원회·포상금 2027.1.28., "
            "작업중지 범위 확대·반복 사망사고 과징금 … 2027.4.28.」 — 시행령·시행규칙은 이 날짜에 맞추는 정비."
        ),
    },
    "20261210-1": {
        "certainty": "confirmed",
        "why": (
            "공시 의무와 기한이 개정 법률에서 정해졌다. 원문: "
            "「개정 산업안전보건법에 따라 … 매년 4월 30일까지 … 공시해야 한다」 / "
            "「첫 공시는 2026년 실적 기준 2027년 4월 30일」. 가이드(안)은 작성기준만 정하는 중."
        ),
    },
    "20261210-3": {
        "certainty": "confirmed",
        "why": (
            "20261210-1 과 같은 사안·같은 법정 기한. 원문: "
            "「첫 공시(2027년 4월 30일) 일정에 맞춰」. (가이드 세부 기준은 확정 전)"
        ),
    },
    "20261209-5": {
        "certainty": "confirmed",
        "why": (
            "2027.9.30 은 확대(잠정합의)가 아니라 이미 시행 중인 CBAM 규정상 첫 연간 신고 기한. 원문: "
            "「올해 수출분의 첫 연간 신고 기한은 2027.9.30.」 / 확대 적용(2028.1.1.)은 잠정합의 상태."
        ),
    },
}

# ── effectiveKind(날짜 종류) — 19건 전수, 원문 근거 ─────────────────────
DATE_KIND_BY_ID = {
    "20261014-1": ("시행일", "「유해화학물질의 규정수량에 관한 규정」 개정 고시가 12/19 시행 — 규범 자체의 시행일"),
    "20261209-1": ("시행일", "지정고시·규정수량 고시가 12/19 시행 — 규범 자체의 시행일"),
    "20261211-6": ("적용일", "시행규칙은 12/10 공포·시행, 12/22는 부칙의 「일부 조항 적용」 단계"),
    "20260327-1": ("적용일", "고시는 2026-07-01 시행, 2027-01-01은 기존 취급자의 확인·표시 의무 적용일(경과조치 기한)"),
    "20260714-1": ("개정안 목표일", "입법예고된 시행령 개정안에 적힌 「2027-01-01 시행」(사망재해 공표 기준) — 공포 전"),
    "20260715-1": ("개정안 목표일", "입법예고안이 「2027년 1월 1일 시행을 목표로 한다」고 밝힌 날"),
    "20260802-1": ("적용일", "고시는 2026-08-02 시행, 2027-01-01은 신규 규제물질의 취급기준 준수 의무 적용일"),
    "20261104-1": ("적용일", "지침은 11/4 전부개정, 2027-01-01은 50인 이상 사업장 과태료 적용 개시일"),
    "20261210-9": ("적용일", "고시안의 「2027년도」 분담금률 적용 연도 — 연 단위(precision=year)"),
    "20261211-1": ("적용일", "기본계획상 2027년부터 적용되는 이행 목표(페트 재생원료 15% 등) — 연 단위"),
    "20261210-11": ("시행일", "EPA 최종규칙의 시행일(2027.1.8.)"),
    "20261209-2": ("시행일", "공포된 법률(제22122호) 부칙의 시행일(안전한일터위원회·포상금)"),
    "20261204-2": ("적용일", "시행규칙은 12/4 공포·시행, 2027-03-05는 계약서 첨부 의무 적용일"),
    "20261210-1": ("신고·제출 마감일", "2026년 실적 기준 첫 공시 제출 기한(매년 4/30)"),
    "20261210-3": ("신고·제출 마감일", "20261210-1 과 같은 공시 제출 기한"),
    "20261210-6": ("시행일", "시행령은 2026-12-03 시행, 일부 조문(생명안전종합계획 등)은 2027-06-03 시행 — 부칙의 「시행」"),
    "20261209-5": ("신고·제출 마감일", "올해 수출분 CBAM 첫 연간 신고 기한"),
    "20261203-2": ("적용일", "HazCom 혼합물 제조·수입·유통사의 라벨·프로그램 의무 일정"),
    "20261207-2": ("개정안 목표일", "지정고시 개정(안)이 밝힌 시행일(큐멘 함유 연료 혼합물) — 공포 전"),
}

# ── 값 자체를 고치는 정정 ──────────────────────────────────────────────
# 20260327-1 의 첫 단계 note: 2026-07-01 은 고시 자체 시행일이고, 확인·표시·수입신고 유예 기한은
# 2027-01-01(다음 단계)이다. 승인본 매핑표의 note 오기를 바로잡는다(날짜 배열은 그대로).
STAGE_NOTE_FIXES = {
    ("20260327-1", 0): ("확인·표시·수입신고", "고시 시행"),
}


def effective_certainty(row: dict) -> tuple[str | None, str]:
    """(certainty, source) — source 는 'basis' | 'override' | 'null'."""
    eff = row.get("effectiveFrom")
    if not eff:
        return None, "null"
    bid = row["id"]
    if bid in CERTAINTY_OVERRIDES:
        return CERTAINTY_OVERRIDES[bid]["certainty"], "override"
    basis = row.get("effectiveBasis")
    if basis not in BASIS_TO_CERTAINTY:
        raise SystemExit(f"[{bid}] effectiveBasis={basis!r} 에 대응하는 effectiveCertainty 규칙이 없습니다.")
    return BASIS_TO_CERTAINTY[basis], "basis"


def effective_kind(row: dict) -> tuple[str | None, str]:
    """(kind, why) — 날짜 종류. 표에 없는 id 는 추측하지 않고 중단."""
    eff = row.get("effectiveFrom")
    if not eff:
        return None, ""
    bid = row["id"]
    if bid not in DATE_KIND_BY_ID:
        raise SystemExit(f"[{bid}] effectiveFrom={eff} 의 날짜 종류(effectiveKind)가 표에 없습니다 — 원문 확인 후 추가하세요.")
    kind, why = DATE_KIND_BY_ID[bid]
    if kind not in DATE_KINDS:
        raise SystemExit(f"[{bid}] effectiveKind={kind!r} 는 허용값이 아닙니다.")
    return kind, why


def fix_stages(bid: str, stages):
    """STAGE_NOTE_FIXES 를 적용하고, 원본 값이 예상과 같은지 확인한다."""
    if not stages:
        return stages
    out = copy.deepcopy(stages)
    for (target_id, idx), (old, new) in STAGE_NOTE_FIXES.items():
        if target_id != bid:
            continue
        if idx >= len(out) or out[idx].get("note") != old:
            raise SystemExit(f"[{bid}] 단계 note 정정 대상이 예상과 다릅니다: {out[idx] if idx < len(out) else None}")
        out[idx]["note"] = new
    return out


def build_entry(orig: dict, row: dict) -> dict:
    certainty, _ = effective_certainty(row)
    kind, _ = effective_kind(row)
    entry = copy.deepcopy(orig)  # 기존 12필드: 값·키 순서 그대로
    entry["section"] = row["section"]
    entry["docType"] = row["docType"]
    entry["stage"] = row["stage"]
    entry["effectiveFrom"] = row.get("effectiveFrom")
    entry["effectiveKind"] = kind
    entry["effectiveCertainty"] = certainty
    entry["effectiveBasis"] = row.get("effectiveBasis")
    entry["effectivePrecision"] = row.get("effectivePrecision")
    entry["effectiveStages"] = fix_stages(row["id"], row.get("effectiveStages"))
    entry["needsReview"] = bool(row.get("needsReview", False))
    entry["accidentId"] = row.get("accidentId")
    entry["accidentGroupId"] = row.get("accidentGroupId")
    entry["relatedBriefingIds"] = row.get("relatedBriefingIds", [])
    return entry


def assert_original_fields_unchanged(orig: dict, entry: dict, bid: str) -> None:
    """기존 12필드가 값·키 순서 모두 그대로인지 즉시 확인한다."""
    base = [k for k in entry.keys() if k not in NEW_FIELD_ORDER]
    expected_base = [k for k in orig.keys()]
    if base != expected_base:
        raise SystemExit(f"[{bid}] 기존 필드 키 순서가 바뀌었습니다: {base} != {expected_base}")
    for key in ORIGINAL_FIELDS:
        if key in orig and json.dumps(orig[key], ensure_ascii=False, sort_keys=True) != \
                json.dumps(entry.get(key), ensure_ascii=False, sort_keys=True):
            raise SystemExit(f"[{bid}] 기존 필드 '{key}' 값이 바뀌었습니다.")


def migrate(data: dict, mapping: dict) -> tuple[dict, list[dict]]:
    rows = {r["id"]: r for r in mapping["briefings"]}
    report = []
    known = set()
    briefings = []
    for orig in data["briefings"]:
        bid = orig["id"]
        if bid not in rows:
            raise SystemExit(f"[{bid}] 매핑표에 없는 브리핑 id 입니다.")
        row = rows[bid]
        known.add(bid)
        entry = build_entry(orig, row)
        assert_original_fields_unchanged(orig, entry, bid)
        briefings.append(entry)
        kind, why = effective_kind(row)
        certainty, src = effective_certainty(row)
        report.append({
            "id": bid, "date": orig["date"], "title": orig["title"],
            "section": entry["section"], "docType": entry["docType"], "stage": entry["stage"],
            "effectiveFrom": entry["effectiveFrom"], "effectiveKind": kind,
            "effectiveCertainty": certainty,
            "effectiveBasis": entry["effectiveBasis"], "certaintySource": src,
            "kindWhy": why,
            "precision": entry["effectivePrecision"],
            "stages": len(entry["effectiveStages"] or []),
            "needsReview": entry["needsReview"],
            "accidentId": entry["accidentId"], "accidentGroupId": entry["accidentGroupId"],
        })
    extra = set(rows) - known
    if extra:
        raise SystemExit(f"매핑표에만 있고 데이터에 없는 id: {sorted(extra)}")

    meta = copy.deepcopy(data.get("meta", {}))
    meta["schemaVersion"] = 3
    meta["taxonomyVersion"] = TAXONOMY_VERSION

    # 최상위 키 순서를 원본 그대로 유지한다(briefings 자리에만 새 목록을 끼워 넣는다).
    out = {}
    for key, value in data.items():
        if key == "briefings":
            out["briefings"] = briefings
        elif key == "meta":
            out["meta"] = meta
        else:
            out[key] = value  # 다른 섹션은 같은 객체를 그대로(참조) 사용 — 값 변경 없음
    if "briefings" not in out:
        out["briefings"] = briefings
    if "meta" not in out:
        out["meta"] = meta

    # v3 신규 13필드가 114건 전부에 고정 순서로 있는지 확인
    for entry in out["briefings"]:
        base = [k for k in entry.keys() if k not in NEW_FIELD_ORDER]
        if base + NEW_FIELD_ORDER != list(entry.keys()):
            raise SystemExit(f"[{entry['id']}] 키 구성이 기존 필드 + 신규 13필드 순서가 아닙니다.")
    return out, report


def main() -> int:
    ap = argparse.ArgumentParser(description="브리핑 v3(13필드) dry-run 마이그레이션")
    ap.add_argument("--data", required=True, help="원본 data/hseData.json (schemaVersion 2, 읽기만)")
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

    kinds, certs, cross = {}, {}, {}
    for r in report:
        if not r["effectiveFrom"]:
            continue
        kinds[r["effectiveKind"]] = kinds.get(r["effectiveKind"], 0) + 1
        certs[r["effectiveCertainty"]] = certs.get(r["effectiveCertainty"], 0) + 1
        key = f"{r['effectiveKind']} × {r['effectiveCertainty']}"
        cross[key] = cross.get(key, 0) + 1
    print(f"dry-run 완료: 브리핑 {len(out['briefings'])}건, 신규필드 13종 추가, "
          f"meta.schemaVersion={out['meta']['schemaVersion']}, taxonomyVersion={out['meta']['taxonomyVersion']}")
    print(f"effectiveKind(날짜 종류) 분포: {kinds}")
    print(f"effectiveCertainty(확정 여부) 분포: {certs}")
    print(f"교차 분포: {cross}")
    print(f"확정 예외 {sum(1 for r in report if r['certaintySource'] == 'override')}건: "
          + ", ".join(r["id"] for r in report if r["certaintySource"] == "override"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
