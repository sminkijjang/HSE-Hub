#!/usr/bin/env python3
"""새 중대재해 사고를 data/hseData.json 의 recentAccidents[] 에 추가한다.

매일 아침 브리핑 실행 시, 확인된 사고를 이 스크립트로 넣으면 「최근 사고 (1년)」 탭에 반영된다.
주요 사고는 --lessons 로 심화 Lessons 항목도 함께 추가할 수 있다.

사용 예:
    python3 scripts/add_accidents.py new-accidents.json
    python3 scripts/add_accidents.py new-accidents.json --lessons new-lessons.json
    python3 scripts/add_accidents.py new-accidents.json --dry-run
    python3 scripts/add_accidents.py new-accidents.json --prune          # 1년 지난 항목 삭제
    python3 scripts/add_accidents.py new-accidents.json --prune --max-age-days 400

new-accidents.json 형식 (배열, 항목 1개 이상):

[
  {
    "date": "2026-12-10",                 // YYYY-MM-DD (사고 발생일)
    "title": "...",                       // 사고명 (지역·업종·피해 포함 권장)
    "industry": "제조",                    // 건설 | 제조 | 화학·에너지 | 기타
    "type": "끼임",                        // 떨어짐 | 끼임 | 부딪힘 | 맞음 | 깔림·뒤집힘 |
                                          // 무너짐·매몰 | 질식·중독 | 화재·폭발 | 감전 등
    "location": "경기 화성시",
    "casualties": "1명 사망",
    "summary": "...",                     // 사고 내용 2~3문장
    "cause": "...",                       // 원인 요약 (공개자료·조사 기준)
    "isMajor": false,                     // 주요 이슈 여부
    "sourceName": "고용노동부 중대재해 사이렌 (2026-12-10)",
    "sourceUrl": "https://...",            // 실제 확인된 원문 링크 (필수)
    "tags": ["지게차", "LOTO"]             // 선택
  }
]

new-lessons.json 형식 (선택, 배열):

[
  {
    "year": "2026",
    "title": "...",
    "accidentSummary": "...",
    "directCause": "...",
    "rootCause": "...",
    "sifPerspective": "...",
    "prevention": "...",
    "sourceName": "...",
    "sourceUrl": "https://...",
    "tags": ["..."]
  }
]

중복 판단: 같은 날짜·같은 제목(공백/기호 무시) 또는 같은 원문 URL 이면 건너뛴다.
id 는 ra-YYYYMMDD-N 형식으로 자동 부여하고, 최신 날짜 우선으로 정렬한다.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATA = ROOT / "data" / "hseData.json"
KST = ZoneInfo("Asia/Seoul")

ACC_REQUIRED = ["date", "title", "industry", "type", "location", "casualties", "summary", "cause", "sourceName", "sourceUrl"]
LESSON_REQUIRED = ["year", "title", "accidentSummary", "directCause", "rootCause", "sifPerspective", "prevention", "sourceName", "sourceUrl"]


def norm(text: str) -> str:
    return re.sub(r"[\s\-–—·,.\"'“”‘’()\[\]]+", "", str(text)).lower()


def load_json(path: Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def save_json(path: Path, data) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    tmp.replace(path)


def is_url(value: str) -> bool:
    return bool(re.match(r"^https?://[^\s]+$", value or ""))


def validate_acc(item: dict, idx: int) -> list[str]:
    errors = []
    for key in ACC_REQUIRED:
        if not isinstance(item.get(key), str) or not item[key].strip():
            errors.append(f"[사고 {idx}] '{key}' 값이 비어 있습니다.")
    date = str(item.get("date", ""))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        errors.append(f"[사고 {idx}] date 는 YYYY-MM-DD 형식이어야 합니다: {date!r}")
    else:
        try:
            dt.date.fromisoformat(date)
        except ValueError:
            errors.append(f"[사고 {idx}] 존재하지 않는 날짜입니다: {date!r}")
    if item.get("sourceUrl") and not is_url(item["sourceUrl"]):
        errors.append(f"[사고 {idx}] sourceUrl 은 http(s) 주소여야 합니다: {item['sourceUrl']!r}")
    if "isMajor" in item and not isinstance(item["isMajor"], bool):
        errors.append(f"[사고 {idx}] isMajor 는 true/false 여야 합니다.")
    if "tags" in item and not (isinstance(item["tags"], list) and all(isinstance(t, str) for t in item["tags"])):
        errors.append(f"[사고 {idx}] tags 는 문자열 배열이어야 합니다.")
    return errors


def validate_lesson(item: dict, idx: int) -> list[str]:
    errors = []
    for key in LESSON_REQUIRED:
        if not isinstance(item.get(key), str) or not item[key].strip():
            errors.append(f"[Lessons {idx}] '{key}' 값이 비어 있습니다.")
    if item.get("sourceUrl") and not is_url(item["sourceUrl"]):
        errors.append(f"[Lessons {idx}] sourceUrl 은 http(s) 주소여야 합니다: {item['sourceUrl']!r}")
    if "tags" in item and not (isinstance(item["tags"], list) and all(isinstance(t, str) for t in item["tags"])):
        errors.append(f"[Lessons {idx}] tags 는 문자열 배열이어야 합니다.")
    return errors


def load_input(path: str, key: str):
    payload = load_json(Path(path))
    if isinstance(payload, dict) and key in payload:
        payload = payload[key]
    if not isinstance(payload, list) or not payload:
        raise ValueError(f"{path}: 항목 배열이어야 합니다.")
    return payload


def next_acc_id(accidents: list[dict], date: str) -> str:
    prefix = "ra-" + date.replace("-", "") + "-"
    used = set()
    for a in accidents:
        m = re.fullmatch(re.escape(prefix) + r"(\d+)", str(a.get("id", "")))
        if m:
            used.add(int(m.group(1)))
    n = 1
    while n in used:
        n += 1
    return f"{prefix}{n}"


def next_lesson_id(lessons: list[dict]) -> str:
    used = set()
    for l in lessons:
        m = re.fullmatch(r"l(\d+)", str(l.get("id", "")))
        if m:
            used.add(int(m.group(1)))
    n = 1
    while n in used:
        n += 1
    return f"l{n}"


def main() -> int:
    ap = argparse.ArgumentParser(description="중대재해 사고 recentAccidents / lessons 추가")
    ap.add_argument("items", help="추가할 사고 JSON 파일 경로")
    ap.add_argument("--lessons", help="추가할 Lessons JSON 파일 경로 (선택)")
    ap.add_argument("--data", default=str(DEFAULT_DATA), help="대상 데이터 파일 (기본: data/hseData.json)")
    ap.add_argument("--dry-run", action="store_true", help="파일을 저장하지 않고 결과만 출력")
    ap.add_argument("--prune", action="store_true", help="max-age-days 보다 오래된 사고 삭제")
    ap.add_argument("--max-age-days", type=int, default=365, help="보존 기간 일수 (기본 365, --prune 과 함께 사용)")
    args = ap.parse_args()

    data_path = Path(args.data)
    data = load_json(data_path)
    accidents = data.setdefault("recentAccidents", [])
    lessons = data.setdefault("lessons", [])

    try:
        incoming = load_input(args.items, "recentAccidents")
        incoming_lessons = load_input(args.lessons, "lessons") if args.lessons else []
    except (ValueError, json.JSONDecodeError) as exc:
        print(f"입력 파일을 읽을 수 없습니다: {exc}", file=sys.stderr)
        return 2

    errors = []
    for i, item in enumerate(incoming):
        if not isinstance(item, dict):
            errors.append(f"[사고 {i}] 항목이 객체가 아닙니다.")
            continue
        errors += validate_acc(item, i)
    for i, item in enumerate(incoming_lessons):
        if not isinstance(item, dict):
            errors.append(f"[Lessons {i}] 항목이 객체가 아닙니다.")
            continue
        errors += validate_lesson(item, i)
    if errors:
        print("검증 실패:\n- " + "\n- ".join(errors), file=sys.stderr)
        return 1

    existing_keys = {(a.get("date"), norm(a.get("title", ""))) for a in accidents}
    existing_urls = {(a.get("sourceUrl") or "").strip() for a in accidents}

    added, skipped = [], []
    for item in incoming:
        url = item["sourceUrl"].strip()
        key = (item["date"], norm(item["title"]))
        if key in existing_keys or url in existing_urls:
            skipped.append(item["title"])
            continue
        entry = {
            "id": next_acc_id(accidents, item["date"]),
            "date": item["date"],
            "title": item["title"].strip(),
            "industry": item["industry"].strip(),
            "type": item["type"].strip(),
            "location": item["location"].strip(),
            "casualties": item["casualties"].strip(),
            "summary": item["summary"].strip(),
            "cause": item["cause"].strip(),
            "isMajor": bool(item.get("isMajor", False)),
            "sourceName": item["sourceName"].strip(),
            "sourceUrl": url,
            "tags": item.get("tags") or [],
        }
        accidents.append(entry)
        existing_keys.add(key)
        existing_urls.add(url)
        added.append(entry)

    acc_sorted = sorted(accidents, key=lambda a: (a.get("date", ""), a.get("id", "")), reverse=True)

    pruned = []
    if args.prune:
        cutoff = dt.datetime.now(KST).date() - dt.timedelta(days=args.max_age_days)
        keep = []
        for a in acc_sorted:
            try:
                d = dt.date.fromisoformat(str(a.get("date", "")))
            except ValueError:
                keep.append(a)
                continue
            if d < cutoff:
                pruned.append(a)
            else:
                keep.append(a)
        acc_sorted = keep

    lesson_titles = {norm(l.get("title", "")) for l in lessons}
    lesson_urls = {(l.get("sourceUrl") or "").strip() for l in lessons}
    added_lessons, skipped_lessons = [], []
    for item in incoming_lessons:
        url = item["sourceUrl"].strip()
        key = norm(item["title"])
        if key in lesson_titles or url in lesson_urls:
            skipped_lessons.append(item["title"])
            continue
        entry = {"id": next_lesson_id(lessons), "year": str(item["year"]).strip(), "title": item["title"].strip()}
        for field in ("accidentSummary", "directCause", "rootCause", "sifPerspective", "prevention"):
            entry[field] = item[field].strip()
        entry["sourceName"] = item["sourceName"].strip()
        entry["sourceUrl"] = url
        entry["tags"] = item.get("tags") or []
        lessons.append(entry)
        lesson_titles.add(key)
        lesson_urls.add(url)
        added_lessons.append(entry)

    data["recentAccidents"] = acc_sorted

    now = dt.datetime.now(KST)
    meta = data.setdefault("meta", {})
    meta["dataAsOf"] = now.date().isoformat()
    meta["updatedAt"] = now.replace(microsecond=0).isoformat()

    if not args.dry_run and (added or pruned or added_lessons):
        save_json(data_path, data)

    print(f"사고 추가 {len(added)}건 / 건너뜀 {len(skipped)}건 / 정리 {len(pruned)}건 / 전체 {len(acc_sorted)}건"
          + (" (dry-run: 저장하지 않음)" if args.dry_run else ""))
    for e in added:
        print(f"  + {e['id']}  {e['date']}  [{e['industry']}/{e['type']}]  {e['title']}")
    for t in skipped:
        print(f"  = 이미 있음: {t}")
    for e in pruned:
        print(f"  - {e['id']}  {e['date']}  {e['title']}")
    print(f"Lessons 추가 {len(added_lessons)}건 / 건너뜀 {len(skipped_lessons)}건 / 전체 {len(lessons)}건")
    for e in added_lessons:
        print(f"  + {e['id']}  [{e['year']}]  {e['title']}")
    for t in skipped_lessons:
        print(f"  = 이미 있음: {t}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
