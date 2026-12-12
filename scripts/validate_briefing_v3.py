#!/usr/bin/env python3
"""브리핑 v3(신규 13필드) 검증 스크립트 — 읽기 전용. 두 가지 모드가 있다.

  --mode dryrun (기본) : 마이그레이션 직전/직후 전수 검증. 건수·분포까지 고정값으로 assert.
  --mode daily         : 매일 자동 반영 뒤 실행. 새 항목 추가를 허용하고,
                         '기존 항목의 기존 필드가 그대로인가' + '새 항목의 스키마·참조가 옳은가'를 본다.

두 축
  effectiveKind      = 날짜의 종류   (시행일 | 적용일 | 신고·제출 마감일 | 개정안 목표일 | null)
  effectiveCertainty = 확정 여부      (confirmed | planned | proposed | null)

[1] 구조 (두 모드 공통)
  1-2  meta.schemaVersion == 3, meta 의 나머지 키는 원본과 동일
  1-3  각 항목의 키 = 기존 필드(원래 순서) + 신규 13필드(정해진 순서), 그 외 키 없음
  1-4  기존 항목의 기존 12필드 값이 원본과 **전수 동일**(canonical JSON 비교)
  1-5  briefings 이외 섹션(lessons·ddays·checklists·hazardMaterials·recentAccidents) 원본과 동일

[2] 분류 (dryrun 모드)
  2-1  전체 114 = 법령·고시 17 + 주요 사고 11 + HSE 뉴스 86 (section 누락 0)
  2-3  effectiveFrom 19건, basis 10/1/8, precision day 17 / year 2
  2-4  effectiveKind 분포 시행일 5 / 적용일 8 / 신고·제출 마감일 3 / 개정안 목표일 3
       effectiveCertainty 분포 confirmed 14 / planned 1 / proposed 4, 확정 예외 4건 일치
       19건 교차 분포(표) 일치 · kind=개정안 목표일 은 certainty=proposed
  2-5  effectiveStages 8건, 20260327-1 첫 단계 note='고시 시행'(정정 반영)
  2-6  needsReview 정확히 5건(지정 id)
  2-7  accidentId 8건 / accidentGroupId 3건
  2-10 주요 사고 카드 23장 = isMajor 18 + 승격 2 + 그룹 3
  2-11 오늘의 브리핑 7일 35(4/7/24) · 30일 44(7/8/29), D-7 2 · D-30 11 (기준일 2026-12-12)

[3] 스키마 (두 모드 공통 — 새로 들어온 항목도 여기서 걸린다)
  3-1  section·docType·stage·effectiveKind·effectiveCertainty·effectiveBasis 값이 enum 안
  3-2  effectiveFrom ⇔ effectiveKind ⇔ effectiveCertainty 1:1, 날짜 형식, precision day|year
  3-2b kind='개정안 목표일' 이면 certainty='proposed'
  3-3  effectiveStages 날짜 오름차순, accidentId 는 형식 + recentAccidents 존재,
       accidentGroupId 는 ag-<slug>, relatedBriefingIds 는 존재하는 id
  3-4  needsReview boolean, id 중복 없음
  3-5  section ↔ docType ↔ stage 정합성 (아래 표 벗어나면 실패)
         law → 법령개정·고시개정 / accident → 사고발생·사고후속
         news → 입법예고·행정예고·국회계류·규제개선추진·해외규제·일반뉴스·사고후속
         법령개정·고시개정 → 시행·시행예정 / 입법예고·행정예고 → 입법예고·행정예고·심사
         국회계류 → 발의·심사·국회 / 규제개선추진 → 추진·심사 / 해외규제 → 시행·시행예정·해당없음
         일반뉴스 → 해당없음·점검·감독·마감·추진 / 사고발생 → 해당없음·조사
         사고후속 → 수사·조사·판결·감독·해당없음
  3-6  파생·불일치 항목은 needsReview=true (false 로 끌 수 없음)
         basis 없이 날짜만 / basis·certainty 불일치(문서화된 CERTAINTY_OVERRIDE_IDS 제외)
         / 날짜 없이 kind·certainty·basis
       ※ section·docType·stage 가 status 에서 자동 파생됐는지는 저장된 데이터만으로 알 수 없으므로
         그 강제는 add_briefings.py 입력 단계에서 한다(이 검증기는 데이터에 남는 흔적을 본다).

사용 예
    python3 scripts/validate_briefing_v3.py --mode dryrun \
        --backup deliverables/2026-12-12-briefing-v3-dryrun/backup/hseData.ea73177.v2.json \
        --candidate data/hseData.json
    python3 scripts/validate_briefing_v3.py --mode daily --backup /tmp/hseData.prev.json --candidate data/hseData.json
"""
from __future__ import annotations

import argparse
import copy
import datetime as dt
import json
import re
import sys
from pathlib import Path

NEW_FIELD_ORDER = [
    "section", "docType", "stage", "effectiveFrom", "effectiveKind", "effectiveCertainty",
    "effectiveBasis", "effectivePrecision", "effectiveStages", "needsReview",
    "accidentId", "accidentGroupId", "relatedBriefingIds",
]
ORIGINAL_FIELDS = ["id", "date", "category", "status", "title", "summary", "core",
                   "target", "action", "tags", "source", "top"]
SECTIONS = {"law", "accident", "news"}
DOC_TYPES = {"법령개정", "고시개정", "입법예고", "행정예고", "국회계류", "규제개선추진",
             "사고발생", "사고후속", "해외규제", "일반뉴스"}
STAGES = {"시행", "시행예정", "입법예고", "행정예고", "국회", "발의", "심사", "추진",
          "점검", "감독", "마감", "수사", "조사", "판결", "해당없음"}
# section ↔ docType ↔ stage 정합성 표 — add_briefings.py 와 같은 표를 쓴다
SECTION_DOC_TYPES = {
    "law": {"법령개정", "고시개정"},
    "accident": {"사고발생", "사고후속"},
    # news 의 사고후속 = 사고 조사·감독 결과를 보도한 뉴스 항목
    "news": {"입법예고", "행정예고", "국회계류", "규제개선추진", "해외규제", "일반뉴스", "사고후속"},
}
DOC_TYPE_STAGES = {
    "법령개정": {"시행", "시행예정"},
    "고시개정": {"시행", "시행예정"},
    "입법예고": {"입법예고", "심사"},
    "행정예고": {"행정예고", "심사"},
    "국회계류": {"발의", "심사", "국회"},
    "규제개선추진": {"추진", "심사"},
    "해외규제": {"시행", "시행예정", "해당없음"},
    "일반뉴스": {"해당없음", "점검", "감독", "마감", "추진"},
    "사고발생": {"해당없음", "조사"},
    "사고후속": {"수사", "조사", "판결", "감독", "해당없음"},
}
DATE_KINDS = {"시행일", "적용일", "신고·제출 마감일", "개정안 목표일"}
CERTAINTIES = {"confirmed", "planned", "proposed"}
BASES = {"법령·고시", "계획·가이드", "개정안·잠정합의"}
BASIS_TO_CERTAINTY = {"법령·고시": "confirmed", "계획·가이드": "planned", "개정안·잠정합의": "proposed"}
REVIEW_IDS = {"20260820-2", "20261001-1", "20261210-7", "20261211-4", "20261211-5"}
CERTAINTY_OVERRIDE_IDS = {"20261209-2", "20261210-1", "20261210-3", "20261209-5"}
GROUP_SLUGS = {"ag-banyan-tree-fire", "ag-seah-bestel-gunsan", "ag-spc-samlip-sihwa"}
EXPECTED_KIND_DIST = {"시행일": 5, "적용일": 8, "신고·제출 마감일": 3, "개정안 목표일": 3}
EXPECTED_CERTAINTY_DIST = {"confirmed": 14, "planned": 1, "proposed": 4}
EXPECTED_CROSS = {
    ("시행일", "confirmed"): 5,
    ("적용일", "confirmed"): 6,
    ("적용일", "planned"): 1,
    ("적용일", "proposed"): 1,
    ("신고·제출 마감일", "confirmed"): 3,
    ("개정안 목표일", "proposed"): 3,
}
AS_OF = dt.date(2026, 12, 12)

FAILS: list[str] = []
CHECKS = 0
MODE = "dryrun"


def check(cond: bool, label: str, detail: str = "") -> None:
    global CHECKS
    CHECKS += 1
    if not cond:
        FAILS.append(f"{label}" + (f" — {detail}" if detail else ""))
    print(("  OK   " if cond else "  FAIL ") + label + (f"  ({detail})" if detail and not cond else ""))


def canon(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _safe_date(value):
    try:
        return dt.date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def cross_errors(section, doc, stage, where: str) -> list[str]:
    """section ↔ docType ↔ stage 교차 정합성 위반 목록."""
    out = []
    if section and doc and section in SECTION_DOC_TYPES and doc not in SECTION_DOC_TYPES[section]:
        out.append(f"{where}: section={section}에 docType={doc} 불가")
    if doc and stage and doc in DOC_TYPE_STAGES and stage not in DOC_TYPE_STAGES[doc]:
        out.append(f"{where}: docType={doc}에 stage={stage} 불가")
    return out


def main() -> int:
    global MODE
    ap = argparse.ArgumentParser()
    ap.add_argument("--backup", required=True, help="직전(원본) JSON")
    ap.add_argument("--candidate", required=True, help="검증 대상 JSON")
    ap.add_argument("--mode", choices=["dryrun", "daily"], default="dryrun")
    ap.add_argument("--json-out", help="검증 결과 요약 JSON 경로")
    args = ap.parse_args()
    MODE = args.mode
    dryrun = MODE == "dryrun"

    old = json.loads(Path(args.backup).read_text(encoding="utf-8"))
    new = json.loads(Path(args.candidate).read_text(encoding="utf-8"))
    old_b = {b["id"]: b for b in old["briefings"]}
    new_b = {b["id"]: b for b in new["briefings"]}
    ra_old = {a["id"]: a for a in old["recentAccidents"]}
    ra_new = {a["id"]: a for a in new["recentAccidents"]}

    print(f"[1] 구조 (mode={MODE})")
    if dryrun:
        check(len(new["briefings"]) == 114, "1-1 briefings 114건", str(len(new["briefings"])))
        check(len(new["recentAccidents"]) == 226, "1-1 recentAccidents 226건", str(len(new["recentAccidents"])))
        for key, n in (("ddays", 11), ("lessons", 15), ("checklists", 6), ("hazardMaterials", 6)):
            check(len(new.get(key, [])) == n, f"1-1 {key} {n}건", str(len(new.get(key, []))))
    else:
        added = [i for i in new_b if i not in old_b]
        check(len(new["briefings"]) == len(old["briefings"]) + len(added),
              "1-1 briefings 수 = 이전 + 신규", f"{len(old['briefings'])} + {len(added)}")
    check(new["meta"].get("schemaVersion") == 3, "1-2 meta.schemaVersion == 3", str(new["meta"].get("schemaVersion")))

    meta_old = copy.deepcopy(old["meta"])
    meta_new = copy.deepcopy(new["meta"])
    for key in ("schemaVersion", "taxonomyVersion"):
        meta_old.pop(key, None)
        meta_new.pop(key, None)
    if not dryrun:
        # daily 모드: 반영 시 dataAsOf·updatedAt 은 갱신되는 것이 정상
        for key in ("dataAsOf", "updatedAt"):
            meta_old.pop(key, None)
            meta_new.pop(key, None)
    check(canon(meta_old) == canon(meta_new), "1-2 meta 나머지 키 원본 동일")

    if dryrun:
        check(list(new_b) == list(old_b), "1-3 브리핑 id·순서 원본과 동일")
        check(list(new.keys()) == list(old.keys()), "1-3 최상위 키·순서 원본과 동일",
              f"{list(new.keys())} != {list(old.keys())}")
    else:
        old_order = [i for i in new_b if i in old_b]
        check(old_order == list(old_b), "1-3 기존 브리핑 id·상대 순서 유지")

    key_order_ok = True
    bad_keys = []
    for bid, entry in new_b.items():
        if bid in old_b:
            base = [k for k in old_b[bid].keys() if k not in NEW_FIELD_ORDER]
        else:
            base = [k for k in ORIGINAL_FIELDS if k in entry]
        if list(entry.keys()) != base + NEW_FIELD_ORDER:
            key_order_ok = False
            bad_keys.append(bid)
    check(key_order_ok, "1-3 키 구성 = 기존 필드(원 순서) + 신규 13필드(고정 순서), 그 외 키 없음",
          ",".join(bad_keys[:5]))

    diffs = []
    for bid, ob in old_b.items():
        nb = new_b.get(bid)
        if nb is None:
            diffs.append(f"{bid} 사라짐")
            continue
        for k in ob:
            if canon(ob[k]) != canon(nb.get(k)):
                diffs.append(f"{bid}.{k}")
    check(not diffs, "1-4 기존 항목의 기존 12필드 값 전수 동일(변경 0건)", ",".join(diffs[:8]))

    same_sections = True
    for key in ("lessons", "ddays", "checklists", "hazardMaterials"):
        if canon(old.get(key)) != canon(new.get(key)):
            same_sections = False
            diffs.append(key)
    if dryrun:
        if canon(old.get("recentAccidents")) != canon(new.get("recentAccidents")):
            same_sections = False
            diffs.append("recentAccidents")
    check(same_sections, "1-5 briefings 이외 섹션 원본 동일", ",".join(diffs[-5:]))

    print("[2] 분류" + ("" if dryrun else " (daily 모드에서는 생략)"))
    if dryrun:
        sec = {s: [b for b in new["briefings"] if b.get("section") == s] for s in SECTIONS}
        missing = [b["id"] for b in new["briefings"] if b.get("section") not in SECTIONS]
        check(not missing, "2-1 section 누락 0건", ",".join(missing[:5]))
        check(len(sec["law"]) == 17, "2-1 법령·고시 개정 17건", str(len(sec["law"])))
        check(len(sec["accident"]) == 11, "2-1 주요 사고 11건", str(len(sec["accident"])))
        check(len(sec["news"]) == 86, "2-1 HSE 뉴스 86건", str(len(sec["news"])))
        check(17 + 11 + 86 == 114 == len(new["briefings"]), "2-1 전체 114 = 17 + 11 + 86")

        eff = [b for b in new["briefings"] if b.get("effectiveFrom")]
        check(len(eff) == 19, "2-3 effectiveFrom 19건", str(len(eff)))
        basis_dist = {k: sum(1 for b in eff if b["effectiveBasis"] == k) for k in BASES}
        check(basis_dist == {"법령·고시": 10, "계획·가이드": 1, "개정안·잠정합의": 8},
              "2-3 effectiveBasis 분포 10/1/8", json.dumps(basis_dist, ensure_ascii=False))
        prec = {k: sum(1 for b in eff if b["effectivePrecision"] == k) for k in ("day", "year")}
        check(prec == {"day": 17, "year": 2}, "2-3 effectivePrecision day 17 / year 2", json.dumps(prec))
        past = [f"{b['id']}:{b['effectiveFrom']}" for b in eff
                if _safe_date(b["effectiveFrom"]) and _safe_date(b["effectiveFrom"]) < AS_OF]
        check(not past, "2-3 시행 예정 19건 모두 기준일(2026-12-12) 이후", ",".join(past[:5]))

        kind_dist = {k: sum(1 for b in eff if b["effectiveKind"] == k) for k in DATE_KINDS}
        check(kind_dist == EXPECTED_KIND_DIST,
              "2-4 effectiveKind 분포 시행일 5 / 적용일 8 / 신고·제출 마감일 3 / 개정안 목표일 3",
              json.dumps(kind_dist, ensure_ascii=False))
        cert_dist = {k: sum(1 for b in eff if b["effectiveCertainty"] == k) for k in CERTAINTIES}
        check(cert_dist == EXPECTED_CERTAINTY_DIST,
              "2-4 effectiveCertainty 분포 confirmed 14 / planned 1 / proposed 4",
              json.dumps(cert_dist, ensure_ascii=False))
        overridden = {b["id"] for b in eff
                      if BASIS_TO_CERTAINTY[b["effectiveBasis"]] != b["effectiveCertainty"]}
        check(overridden == CERTAINTY_OVERRIDE_IDS,
              "2-4 basis 파생과 다른 확정 예외 4건이 문서화 목록과 일치", ",".join(sorted(overridden)))
        cross = {}
        for b in eff:
            key = (b["effectiveKind"], b["effectiveCertainty"])
            cross[key] = cross.get(key, 0) + 1
        check(cross == EXPECTED_CROSS, "2-4 19건 교차 분포(effectiveKind × effectiveCertainty) 일치",
              json.dumps({f"{k[0]}×{k[1]}": v for k, v in cross.items()}, ensure_ascii=False))
        bad_target = [b["id"] for b in eff
                      if b["effectiveKind"] == "개정안 목표일" and b["effectiveCertainty"] != "proposed"]
        check(not bad_target, "2-4 kind=개정안 목표일 은 certainty=proposed", ",".join(bad_target[:5]))

        staged = [b for b in new["briefings"] if b.get("effectiveStages")]
        check(len(staged) == 8, "2-5 effectiveStages 8건", str(len(staged)))
        fix = new_b.get("20260327-1", {}).get("effectiveStages") or []
        check(bool(fix) and fix[0].get("date") == "2026-07-01" and fix[0].get("note") == "고시 시행",
              "2-5 20260327-1 첫 단계 note='고시 시행'(정정 반영)",
              json.dumps(fix[:1], ensure_ascii=False))
        review = {b["id"] for b in new["briefings"] if b.get("needsReview")}
        check(review == REVIEW_IDS, "2-6 needsReview 5건(지정 id)", ",".join(sorted(review ^ REVIEW_IDS)))
        linked = [b for b in new["briefings"] if b.get("accidentId")]
        check(len(linked) == 8, "2-7 accidentId 8건", str(len(linked)))
        groups = {b["accidentGroupId"] for b in new["briefings"] if b.get("accidentGroupId")}
        check(groups == GROUP_SLUGS and sum(1 for b in new["briefings"] if b.get("accidentGroupId")) == 3,
              "2-7 accidentGroupId 3건", ",".join(sorted(groups)))
        related = [(b["id"], r) for b in new["briefings"] for r in (b.get("relatedBriefingIds") or [])]
        check(len(related) == 6 and all((r, b) in related for b, r in related),
              "2-8 relatedBriefingIds 3쌍 6건(상호 대칭)")

        minor2 = ("ra-20261009-1", "ra-20261208-3")
        keep_false = [i for i in minor2 if ra_new.get(i, {}).get("isMajor") is False]
        check(keep_false == list(minor2), "2-9 비주요 사고 2건 isMajor=false 유지", ",".join(keep_false))
        follow = {i: sum(1 for b in linked if b["accidentId"] == i) for i in minor2}
        check(all(v >= 1 for v in follow.values()), "2-9 두 사고 모두 후속 브리핑 연결(후속 있음)",
              json.dumps(follow))

        major = [a for a in new["recentAccidents"] if a.get("isMajor")]
        promoted = [i for i in {b["accidentId"] for b in linked} if not ra_old[i].get("isMajor")]
        cards = len(major) + len(promoted) + len(groups)
        check(len(major) == 18, "2-10 isMajor 18건", str(len(major)))
        check(len(promoted) == 2, "2-10 후속 있는 비주요 사고 승격 2건", ",".join(promoted))
        check(cards == 23 and cards == 18 + 2 + 3, "2-10 주요 사고 카드 23장 = 18 + 2 + 3", str(cards))

        for days, expect, label in ((7, {"law": 4, "accident": 7, "news": 24}, "7일 35(4/7/24)"),
                                    (30, {"law": 7, "accident": 8, "news": 29}, "30일 44(7/8/29)")):
            lo = AS_OF - dt.timedelta(days=days - 1)
            sel = [b for b in new["briefings"] if lo <= dt.date.fromisoformat(b["date"]) <= AS_OF]
            dist = {s: sum(1 for b in sel if b["section"] == s) for s in ("law", "accident", "news")}
            total = 35 if days == 7 else 44
            check(len(sel) == total and dist == expect, f"2-11 오늘의 브리핑 {label}",
                  f"{len(sel)} {json.dumps(dist, ensure_ascii=False)}")
        d7 = [b["id"] for b in eff if _safe_date(b["effectiveFrom"])
              and AS_OF <= _safe_date(b["effectiveFrom"]) <= AS_OF + dt.timedelta(days=7)]
        d30 = [b["id"] for b in eff if _safe_date(b["effectiveFrom"])
               and AS_OF <= _safe_date(b["effectiveFrom"]) <= AS_OF + dt.timedelta(days=30)]
        check(len(d7) == 2, "2-11 시행 임박 D-7 2건", ",".join(d7))
        check(len(d30) == 11, "2-11 시행 임박 D-30 11건", str(len(d30)))

    print("[3] 스키마")
    bad_enum = [f"{b['id']}.{f}={b.get(f)!r}" for b in new["briefings"]
                for f, allowed in (("section", SECTIONS), ("docType", DOC_TYPES), ("stage", STAGES))
                if b.get(f) not in allowed]
    check(not bad_enum, "3-1 section·docType·stage enum", ",".join(bad_enum[:5]))
    bad_eb = [f"{b['id']}.{f}={b.get(f)!r}" for b in new["briefings"]
              for f, allowed in (("effectiveKind", DATE_KINDS), ("effectiveCertainty", CERTAINTIES),
                                 ("effectiveBasis", BASES))
              if b.get(f) is not None and b.get(f) not in allowed]
    check(not bad_eb, "3-1 effectiveKind·effectiveCertainty·effectiveBasis enum", ",".join(bad_eb[:5]))
    bad_pair = [b["id"] for b in new["briefings"]
                if not (bool(b.get("effectiveFrom")) == bool(b.get("effectiveKind"))
                        == bool(b.get("effectiveCertainty")))]
    check(not bad_pair, "3-2 effectiveFrom ⇔ effectiveKind ⇔ effectiveCertainty 1:1", ",".join(bad_pair[:5]))
    bad_date = [b["id"] for b in new["briefings"] if b.get("effectiveFrom") and not _safe_date(b["effectiveFrom"])]
    check(not bad_date, "3-2 effectiveFrom 날짜 형식·실재", ",".join(bad_date[:5]))
    bad_prec = [b["id"] for b in new["briefings"] if b.get("effectivePrecision") not in (None, "day", "year")]
    check(not bad_prec, "3-2 effectivePrecision day|year", ",".join(bad_prec[:5]))
    bad_nullish = [b["id"] for b in new["briefings"]
                   if not b.get("effectiveFrom") and any(
                       b.get(k) is not None for k in ("effectiveBasis", "effectivePrecision",
                                                      "effectiveKind", "effectiveCertainty"))]
    check(not bad_nullish, "3-2 날짜 없으면 kind·certainty·basis·precision 모두 null", ",".join(bad_nullish[:5]))
    bad_target = [b["id"] for b in new["briefings"]
                  if b.get("effectiveKind") == "개정안 목표일" and b.get("effectiveCertainty") != "proposed"]
    check(not bad_target, "3-2b kind=개정안 목표일 이면 certainty=proposed", ",".join(bad_target[:5]))
    bad_stage = []
    for b in new["briefings"]:
        stages = b.get("effectiveStages")
        if not stages:
            continue
        dates = [s.get("date") for s in stages]
        if any(not _safe_date(d) for d in dates) or dates != sorted(dates):
            bad_stage.append(b["id"])
    check(not bad_stage, "3-3 effectiveStages 날짜 오름차순·형식", ",".join(bad_stage))
    acc = [(b["id"], b["accidentId"]) for b in new["briefings"] if b.get("accidentId")]
    bad_acc = [f"{i}:{a}" for i, a in acc
               if not (isinstance(a, str) and re.fullmatch(r"ra-\d{8}-\d+", a) and a in ra_new)]
    check(not bad_acc, "3-3 accidentId 형식 + recentAccidents 참조 무결성", ",".join(bad_acc[:5]))
    bad_grp = [f"{b['id']}:{b['accidentGroupId']}" for b in new["briefings"] if b.get("accidentGroupId")
               and not (isinstance(b["accidentGroupId"], str)
                        and re.fullmatch(r"ag-[a-z0-9\-]+", b["accidentGroupId"]))]
    check(not bad_grp, "3-3 accidentGroupId ag-<slug>", ",".join(bad_grp[:5]))
    rel_all = [(b["id"], r) for b in new["briefings"] for r in (b.get("relatedBriefingIds") or [])]
    bad_rel = [f"{i}->{r}" for i, r in rel_all if r not in new_b]
    check(not bad_rel, "3-3 relatedBriefingIds 존재하는 id", ",".join(bad_rel[:5]))
    check(all(isinstance(b.get("needsReview"), bool) for b in new["briefings"]), "3-4 needsReview boolean")
    ids = [b.get("id") for b in new["briefings"]]
    check(len(ids) == len(set(ids)), "3-4 id 중복 없음")

    bad_cross = []
    for b in new["briefings"]:
        bad_cross += cross_errors(b.get("section"), b.get("docType"), b.get("stage"), str(b.get("id")))
    check(not bad_cross,
          f"3-5 section ↔ docType ↔ stage 정합성({len(new['briefings'])}건 전수)", ", ".join(bad_cross[:5]))

    # 3-6 needsReview 강제: 파생·불일치 흔적이 있는데 false 로 적힌 항목은 거부
    unmarked = []
    for b in new["briefings"]:
        eff_from = b.get("effectiveFrom")
        basis = b.get("effectiveBasis")
        cert = b.get("effectiveCertainty")
        reasons = []
        if eff_from and not basis:
            reasons.append("basis 없이 날짜만")
        if eff_from and basis and cert and cert != BASIS_TO_CERTAINTY[basis] and b.get("id") not in CERTAINTY_OVERRIDE_IDS:
            reasons.append("basis·certainty 불일치")
        if not eff_from and any(b.get(k) is not None for k in ("effectiveKind", "effectiveCertainty", "effectiveBasis")):
            reasons.append("날짜 없이 kind·certainty·basis")
        if reasons and b.get("needsReview") is not True:
            unmarked.append(f"{b.get('id')}:{'/'.join(reasons)}")
    check(not unmarked, "3-6 파생·불일치 항목은 needsReview=true(입력에서 false 로 끌 수 없음)",
          ", ".join(unmarked[:5]))

    print()
    print(f"검증 {CHECKS}건 중 실패 {len(FAILS)}건 (mode={MODE})")
    for f in FAILS:
        print("  FAIL " + f)
    result = {"mode": MODE, "checks": CHECKS, "failed": len(FAILS), "failures": FAILS,
              "fields": len(NEW_FIELD_ORDER), "asOf": AS_OF.isoformat(),
              "candidate": args.candidate, "backup": args.backup}
    if args.json_out:
        Path(args.json_out).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0 if not FAILS else 1


if __name__ == "__main__":
    sys.exit(main())
