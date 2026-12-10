#!/usr/bin/env python3
"""새 EHS 브리핑 항목을 data/hseData.json 에 추가한다.

사용 예:
    python3 scripts/add_briefings.py new-items.json
    python3 scripts/add_briefings.py new-items.json --dry-run

new-items.json 형식 (배열, 항목 1개 이상):

[
  {
    "date": "2026-12-10",
    "category": "safety",              // safety | env | psm | fire(소방/위험물) | global
    "status": "시행",                   // 시행/마감/점검 중/자료/의견/사고/판례/입법예고/통계/해외 등 자유 문자열
    "title": "...",
    "summary": "...",                  // 한두 문장 핵심 요약
    "core": "...",                     // 상세 내용(문단)
    "target": "...",                   // 적용 대상 (없으면 빈 문자열)
    "action": "...",                   // 실무 조치
    "tags": ["산안법", "공시"],          // 선택
    "source": {"label": "고용노동부 (2026-12-10)", "url": "https://..."},  // 선택
    "top": 1                            // 선택, 1~5 이면 '핵심' 표시
  }
]

같은 날짜·같은 제목(공백/기호 무시) 또는 같은 원문 URL 이 이미 있으면 건너뛴다.
id 는 YYYYMMDD-N 형식으로 자동 부여한다.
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
CATEGORIES = {"safety", "env", "psm", "global", "fire", "소방/위험물"}
# 화면·API(live-news)는 fire 키를 쓰므로 입력 단계에서 정규화한다
CATEGORY_ALIASES = {"소방/위험물": "fire"}
REQUIRED = ["date", "category", "status", "title", "summary", "core", "action"]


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


def validate(item: dict, idx: int) -> list[str]:
    errors = []
    for key in REQUIRED:
        if not isinstance(item.get(key), str) or not item[key].strip():
            errors.append(f"[{idx}] '{key}' 값이 비어 있습니다.")
    date = str(item.get("date", ""))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        errors.append(f"[{idx}] date 는 YYYY-MM-DD 형식이어야 합니다: {date!r}")
    else:
        try:
            dt.date.fromisoformat(date)
        except ValueError:
            errors.append(f"[{idx}] 존재하지 않는 날짜입니다: {date!r}")
    if item.get("category") not in CATEGORIES:
        errors.append(f"[{idx}] category 는 {sorted(CATEGORIES)} 중 하나여야 합니다: {item.get('category')!r}")
    if "tags" in item and not (isinstance(item["tags"], list) and all(isinstance(t, str) for t in item["tags"])):
        errors.append(f"[{idx}] tags 는 문자열 배열이어야 합니다.")
    if "source" in item:
        src = item["source"]
        if not isinstance(src, dict) or not isinstance(src.get("label"), str):
            errors.append(f"[{idx}] source 는 {{label, url}} 형식이어야 합니다.")
    if "top" in item and not (isinstance(item["top"], int) and 1 <= item["top"] <= 5):
        errors.append(f"[{idx}] top 은 1~5 정수여야 합니다.")
    return errors


def next_id(briefings: list[dict], date: str) -> str:
    prefix = date.replace("-", "")
    used = set()
    for b in briefings:
        m = re.fullmatch(re.escape(prefix) + r"-(\d+)", str(b.get("id", "")))
        if m:
            used.add(int(m.group(1)))
    n = 1
    while n in used:
        n += 1
    return f"{prefix}-{n}"


def sort_key(b: dict):
    top = b.get("top")
    return (b.get("date", ""), -(top if isinstance(top, int) else 99))


def main() -> int:
    ap = argparse.ArgumentParser(description="EHS 브리핑 JSON 추가")
    ap.add_argument("items", help="추가할 항목 JSON 파일 경로")
    ap.add_argument("--data", default=str(DEFAULT_DATA), help="대상 데이터 파일 (기본: data/hseData.json)")
    ap.add_argument("--dry-run", action="store_true", help="파일을 저장하지 않고 결과만 출력")
    args = ap.parse_args()

    data_path = Path(args.data)
    data = load_json(data_path)
    briefings = data.setdefault("briefings", [])

    incoming = load_json(Path(args.items))
    if isinstance(incoming, dict) and "briefings" in incoming:
        incoming = incoming["briefings"]
    if not isinstance(incoming, list) or not incoming:
        print("입력 파일은 항목 배열이어야 합니다.", file=sys.stderr)
        return 2

    errors = []
    for i, item in enumerate(incoming):
        if not isinstance(item, dict):
            errors.append(f"[{i}] 항목이 객체가 아닙니다.")
            continue
        errors += validate(item, i)
    if errors:
        print("검증 실패:\n- " + "\n- ".join(errors), file=sys.stderr)
        return 1

    existing_titles = {(b.get("date"), norm(b.get("title", ""))) for b in briefings}
    existing_urls = {((b.get("source") or {}).get("url") or "").strip() for b in briefings}

    added, skipped = [], []
    for item in incoming:
        url = ((item.get("source") or {}).get("url") or "").strip()
        key = (item["date"], norm(item["title"]))
        if key in existing_titles or (url and url in existing_urls):
            skipped.append(item["title"])
            continue
        entry = {
            "id": next_id(briefings, item["date"]),
            "date": item["date"],
            "category": CATEGORY_ALIASES.get(item["category"], item["category"]),
            "status": item["status"].strip(),
            "title": item["title"].strip(),
            "summary": item["summary"].strip(),
            "core": item["core"].strip(),
            "target": (item.get("target") or "").strip(),
            "action": item["action"].strip(),
            "tags": item.get("tags") or [],
        }
        if item.get("source"):
            entry["source"] = {
                "label": item["source"].get("label", "").strip(),
                "url": (item["source"].get("url") or "").strip(),
            }
        if isinstance(item.get("top"), int):
            entry["top"] = item["top"]
        briefings.append(entry)
        existing_titles.add(key)
        if url:
            existing_urls.add(url)
        added.append(entry)

    briefings.sort(key=sort_key, reverse=True)

    now = dt.datetime.now(KST)
    meta = data.setdefault("meta", {})
    meta["dataAsOf"] = now.date().isoformat()
    meta["updatedAt"] = now.replace(microsecond=0).isoformat()

    if not args.dry_run and added:
        save_json(data_path, data)

    print(f"추가 {len(added)}건 / 건너뜀 {len(skipped)}건 / 전체 {len(briefings)}건"
          + (" (dry-run: 저장하지 않음)" if args.dry_run else ""))
    for e in added:
        print(f"  + {e['id']}  {e['date']}  [{e['category']}]  {e['title']}")
    for t in skipped:
        print(f"  = 이미 있음: {t}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
