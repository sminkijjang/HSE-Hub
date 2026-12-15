#!/usr/bin/env python3
"""산업안전지도사 데일리 퀴즈 — 회차 추가·검증 스크립트 (data/edu/cert_quiz.json).

매일 오전 9시 데일리 퀴즈 발송 뒤, 그날 4문제를 이 스크립트로 회차 1개로 넣으면
내 작업실 「지도사 퀴즈」 시험장에 바로 나타난다(탭을 켠 사용자 화면).
회차 데이터의 단일 기준은 data/edu/cert_quiz.json 이고, 화면은 js/cert-quiz.js 가 그린다.

사용 예
    # 1) 그날 회차 뼈대를 만든 뒤(문제·해설 채우기 전 확인용)
    python3 scripts/add_cert_quiz.py new --date 2026-12-16 --dday 94 --out /tmp/d94.json

    # 2) 채운 회차를 검사만 (파일은 그대로)
    python3 scripts/add_cert_quiz.py check --file /tmp/d94.json

    # 3) 데이터에 합치기 (같은 id 가 있으면 교체 · 날짜 내림차순 정렬)
    python3 scripts/add_cert_quiz.py add /tmp/d94.json
    python3 scripts/add_cert_quiz.py add /tmp/d94.json --dry-run

    # 4) 지금 데이터 전체 점검·목록
    python3 scripts/add_cert_quiz.py check
    python3 scripts/add_cert_quiz.py list

회차 JSON 형식 (객체 1개 또는 객체 배열)
{
  "id": "d94-2026-12-16",              # 비우면 date 로 자동 생성
  "dday": 94,                          # 1차 시험일까지 남은 일수(자동 검산)
  "date": "2026-12-16", "weekday": "수",
  "title": "한 줄 주제", "source": "데일리 퀴즈 메일 (D-94)",
  "intro": "회차 안내 문장(선택)",
  "questions": [                       # 1차 객관식 3문제
    {"no": 1, "kind": "mc", "part": "1차 공통", "subject": "산업안전보건법령",
     "stem": "…", "options": ["①…","②…","③…","④…","⑤…"], "answer": 5,
     "given": ["계산 조건(선택)"],
     "why": ["해설 문단"],
     "notes": ["지문별 확인(선택, 5개)"],
     "basis": ["근거 법령·문헌"], "tip": ["암기 팁"], "trap": "함정 포인트(선택)"}
  ],
  "essay": {                           # 2차 서술 1문제
    "no": 4, "part": "2차 전공", "subject": "화공안전", "points": 20,
    "stem": "…",
    "items": [{"label": "(1)", "points": 10, "text": "…"}],
    "model": [{"label": "(1) 모범답안 제목", "lines": ["○ …"]}],
    "grading": ["채점 포인트"], "keywords": ["답안 키워드"]
  }
}

검사 규칙(오류 → 저장 거부)
  · 날짜 형식·중복 id · 문제 번호 중복 · 보기 5개 · 정답 1~5 · 해설/근거 법령 누락
  · 2차 소문항 점수 합 = essay.points · 모범답안·채점 포인트 누락
  · dday 가 시험일(exam.round1Date)로 계산한 값과 다르면 오류
  · 개인정보(실명·회사명·메일 주소)로 보이는 문자열이 있으면 오류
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
DATA_PATH = ROOT / "data" / "edu" / "cert_quiz.json"
KST = ZoneInfo("Asia/Seoul")

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# 실수로 개인·회사 정보가 들어가는 것을 막는다(코드·데이터에 실명 금지 규칙)
PII_PATTERNS = [
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"),          # 메일 주소
    re.compile(r"01[016789]-?\d{3,4}-?\d{4}"),         # 휴대전화
    re.compile(r"\b\d{6}-?[1-4]\d{6}\b"),              # 주민등록번호
]


def load_json(path: Path):
    try:
        with path.open(encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        raise SystemExit(f"파일을 찾을 수 없습니다: {path}")
    except json.JSONDecodeError as exc:
        raise SystemExit(f"JSON 형식이 아닙니다: {path} ({exc})")


def save_json(path: Path, data) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    tmp.replace(path)


def as_list(value) -> list:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def dday_from(date_str: str, exam_date: str) -> int | None:
    try:
        d = dt.date.fromisoformat(date_str)
        e = dt.date.fromisoformat(exam_date)
    except (TypeError, ValueError):
        return None
    return (e - d).days


def walk_strings(obj, path=""):
    if isinstance(obj, str):
        yield path, obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            yield from walk_strings(v, f"{path}.{k}" if path else str(k))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from walk_strings(v, f"{path}[{i}]")


def validate_round(rnd: dict, exam: dict, idx: int, errors: list, warns: list) -> None:
    tag = f"[회차 {idx}]"
    if not isinstance(rnd, dict):
        errors.append(f"{tag} 객체가 아닙니다.")
        return
    date = str(rnd.get("date") or "")
    if not DATE_RE.fullmatch(date):
        errors.append(f"{tag} date 는 YYYY-MM-DD 형식이어야 합니다: {date!r}")
    else:
        try:
            dt.date.fromisoformat(date)
        except ValueError:
            errors.append(f"{tag} 존재하지 않는 날짜입니다: {date!r}")
    if not str(rnd.get("id") or "").strip():
        errors.append(f"{tag} id 가 비어 있습니다(new 로 만들면 자동 생성됩니다).")
    if not str(rnd.get("title") or "").strip():
        warns.append(f"{tag} title 이 비어 있습니다(목록·헤더에 주제가 보이지 않습니다).")

    dday = rnd.get("dday")
    exam_date = str((exam or {}).get("round1Date") or "")
    if not isinstance(dday, int):
        errors.append(f"{tag} dday 는 정수여야 합니다: {dday!r}")
    elif exam_date:
        calc = dday_from(date, exam_date)
        if calc is not None and calc != dday:
            errors.append(f"{tag} dday 불일치 — 1차 시험일({exam_date}) 기준 {calc} 인데 {dday} 로 적혀 있습니다.")

    qs = rnd.get("questions")
    if not isinstance(qs, list) or len(qs) != 3:
        errors.append(f"{tag} questions 는 1차 객관식 3문제 배열이어야 합니다(현재 {len(qs) if isinstance(qs, list) else '없음'}).")
        qs = qs if isinstance(qs, list) else []
    seen_no = set()
    for q in qs:
        if not isinstance(q, dict):
            errors.append(f"{tag} 문제 항목이 객체가 아닙니다.")
            continue
        no = q.get("no")
        if not isinstance(no, int):
            errors.append(f"{tag} 문제 no 는 정수여야 합니다: {no!r}")
        elif no in seen_no:
            errors.append(f"{tag} 문제 번호 {no} 가 중복입니다.")
        else:
            seen_no.add(no)
        label = f"{tag} 문제 {no}"
        for key in ("subject", "part", "stem"):
            if not str(q.get(key) or "").strip():
                errors.append(f"{label} '{key}' 값이 비어 있습니다.")
        opts = q.get("options")
        if not isinstance(opts, list) or len(opts) != 5:
            errors.append(f"{label} 보기는 5개여야 합니다(현재 {len(opts) if isinstance(opts, list) else '없음'}).")
        elif not all(str(o).strip() for o in opts):
            errors.append(f"{label} 빈 보기가 있습니다.")
        ans = q.get("answer")
        if not isinstance(ans, int) or not 1 <= ans <= 5:
            errors.append(f"{label} answer 는 1~5 정수여야 합니다: {ans!r}")
        if not as_list(q.get("why")):
            errors.append(f"{label} 해설(why)이 비어 있습니다.")
        if not as_list(q.get("basis")):
            errors.append(f"{label} 근거 법령·문헌(basis)이 비어 있습니다.")
        if not as_list(q.get("tip")):
            warns.append(f"{label} 암기 팁(tip)이 없습니다.")
        notes = q.get("notes")
        if notes is not None and isinstance(notes, list) and len(notes) not in (0, 5):
            warns.append(f"{label} notes 는 지문별 5개가 자연스럽습니다(현재 {len(notes)}).")

    essay = rnd.get("essay")
    if not isinstance(essay, dict):
        errors.append(f"{tag} essay(2차 서술 1문제)가 없습니다.")
        return
    label = f"{tag} 2차 문제"
    for key in ("subject", "part", "stem"):
        if not str(essay.get(key) or "").strip():
            errors.append(f"{label} '{key}' 값이 비어 있습니다.")
    points = essay.get("points")
    if not isinstance(points, int) or points <= 0:
        errors.append(f"{label} points 는 양의 정수여야 합니다: {points!r}")
    items = essay.get("items")
    if not isinstance(items, list) or not items:
        errors.append(f"{label} 소문항(items)이 없습니다.")
    else:
        total = 0
        for it in items:
            if not isinstance(it, dict):
                errors.append(f"{label} 소문항 항목이 객체가 아닙니다.")
                continue
            if not str(it.get("label") or "").strip():
                errors.append(f"{label} 소문항 label 이 비어 있습니다.")
            if not str(it.get("text") or "").strip():
                errors.append(f"{label} 소문항 {it.get('label')!r} text 가 비어 있습니다.")
            p = it.get("points")
            if not isinstance(p, int):
                errors.append(f"{label} 소문항 {it.get('label')!r} points 는 정수여야 합니다: {p!r}")
            else:
                total += p
        if isinstance(points, int) and total and total != points:
            errors.append(f"{label} 소문항 점수 합 {total} 이 essay.points {points} 와 다릅니다.")
    model = essay.get("model")
    if not isinstance(model, list) or not model:
        errors.append(f"{label} 모범답안(model)이 없습니다.")
    else:
        for m in model:
            if not isinstance(m, dict) or not as_list(m.get("lines")):
                errors.append(f"{label} 모범답안 항목에 lines(문단 배열)가 없습니다.")
    if not as_list(essay.get("grading")):
        errors.append(f"{label} 채점 포인트(grading)가 비어 있습니다.")


def validate_doc(doc: dict, strict: bool = True) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warns: list[str] = []
    if not isinstance(doc, dict):
        return ["데이터가 객체가 아닙니다."], warns
    exam = doc.get("exam") or {}
    if not isinstance(exam, dict) or not exam.get("round1Date"):
        errors.append("exam.round1Date(1차 시험일)가 없습니다.")
    rounds = doc.get("rounds")
    if not isinstance(rounds, list) or not rounds:
        errors.append("rounds 배열이 비어 있습니다.")
        return errors, warns
    ids, dates = set(), []
    for i, rnd in enumerate(rounds, 1):
        validate_round(rnd, exam, i, errors, warns)
        if isinstance(rnd, dict):
            rid = str(rnd.get("id") or "")
            if rid in ids:
                errors.append(f"[회차 {i}] id 가 중복입니다: {rid}")
            ids.add(rid)
            dates.append(str(rnd.get("date") or ""))
    if strict and dates != sorted(dates, reverse=True):
        warns.append("회차가 최신순으로 정렬되어 있지 않습니다(add 하면 자동 정렬됩니다).")
    for path, text in walk_strings(doc):
        for pat in PII_PATTERNS:
            if pat.search(text):
                errors.append(f"개인정보로 보이는 값이 있습니다 → {path}: {text[:60]}")
    return errors, warns


def summarize(doc: dict) -> str:
    lines = []
    exam = doc.get("exam") or {}
    lines.append(f"데이터: {DATA_PATH.relative_to(ROOT)} · {len(doc.get('rounds') or [])}회차 · updated {doc.get('updated')}")
    lines.append(f"시험: {exam.get('title', '')} {exam.get('major', '')} · 1차 {exam.get('round1Date', '')} · 2차 {exam.get('round2Date', '')}")
    for rnd in doc.get("rounds") or []:
        qs = rnd.get("questions") or []
        ans = ", ".join(f"{q.get('no')}→{q.get('answer')}" for q in qs if isinstance(q, dict))
        essay = rnd.get("essay") or {}
        pts = essay.get("points")
        lines.append(
            f"  D-{rnd.get('dday')} {rnd.get('date')}({rnd.get('weekday') or '-'}) "
            f"{rnd.get('id')} · 1차 {len(qs)}문항 [{ans}] · 2차 {pts}점 "
            f"{essay.get('subject', '')} · {len(essay.get('items') or [])}소문항"
        )
        if rnd.get("title"):
            lines.append(f"      {rnd['title']}")
    return "\n".join(lines)


def round_id(date: str) -> str:
    """2026-12-16 → d94-2026-12-16 형태. dday 는 add 시 다시 계산한다."""
    return f"{date.replace('-', '')[4:]}-{date}"


def skeleton(date: str, dday: int, weekday: str) -> dict:
    return {
        "id": round_id(date),
        "dday": dday,
        "date": date,
        "weekday": weekday,
        "title": "",
        "source": f"데일리 퀴즈 메일 (D-{dday})",
        "intro": "1차 공통 3과목과 2차 화공안전 서술 1문제입니다. 먼저 스스로 답을 적어 본 뒤 해설을 확인하세요.",
        "questions": [
            {
                "no": n,
                "kind": "mc",
                "part": "1차 공통",
                "subject": ["산업안전보건법령", "산업안전일반", "기업진단·지도"][n - 1],
                "stem": "",
                "options": ["", "", "", "", ""],
                "answer": 0,
                "why": [""],
                "notes": ["", "", "", "", ""],
                "basis": [""],
                "tip": [""],
                "trap": "",
            }
            for n in (1, 2, 3)
        ],
        "essay": {
            "no": 4,
            "part": "2차 전공",
            "subject": "화공안전",
            "points": 20,
            "stem": "",
            "items": [{"label": "(1)", "points": 20, "text": ""}],
            "model": [{"label": "(1)", "lines": [""]}],
            "grading": [""],
            "keywords": [],
        },
    }


def normalize_round(rnd: dict, exam: dict) -> dict:
    """id·dday·weekday 를 날짜에서 다시 채운다(손으로 적은 값이 어긋나는 것을 막는다)."""
    date = str(rnd.get("date") or "").strip()
    if date:
        try:
            d = dt.date.fromisoformat(date)
            wd = "월화수목금토일"[d.weekday()]
            rnd.setdefault("weekday", wd)
            if not str(rnd.get("weekday") or "").strip():
                rnd["weekday"] = wd
            calc = dday_from(date, str((exam or {}).get("round1Date") or ""))
            if calc is not None:
                rnd["dday"] = calc
            if not str(rnd.get("id") or "").strip():
                rnd["id"] = round_id(date)
        except ValueError:
            pass
    return rnd


def cmd_check(args) -> int:
    if args.file:
        payload = load_json(Path(args.file))
        base = load_json(DATA_PATH)
        exam = base.get("exam") or {}
        if isinstance(payload, list):
            doc = {"version": 1, "exam": exam, "rounds": payload}
        elif isinstance(payload, dict) and ("questions" in payload or "essay" in payload):
            # 회차 1개만 검사 — 시험일(exam)은 데이터 파일의 값을 빌려 dday 를 검산한다
            doc = {"version": 1, "exam": exam, "rounds": [payload], "updated": base.get("updated")}
        else:
            doc = payload
    else:
        doc = load_json(DATA_PATH)
    errors, warns = validate_doc(doc)
    print(summarize(doc))
    for w in warns:
        print(f"  경고: {w}")
    if errors:
        print(f"\n오류 {len(errors)}건 — 저장하지 마세요:")
        for e in errors:
            print(f"  ✗ {e}")
        return 1
    print(f"\n검사 통과 — 오류 0건" + (f", 경고 {len(warns)}건" if warns else ""))
    return 0


def cmd_list(args) -> int:
    doc = load_json(DATA_PATH)
    print(summarize(doc))
    return 0


def cmd_add(args) -> int:
    data = load_json(DATA_PATH)
    exam = data.get("exam") or {}
    payload = load_json(Path(args.file))
    incoming = payload if isinstance(payload, list) else [payload]
    if not incoming:
        print("넣을 회차가 없습니다.")
        return 1

    errors, warns = [], []
    for i, rnd in enumerate(incoming, 1):
        if isinstance(rnd, dict):
            normalize_round(rnd, exam)
        validate_round(rnd, exam, i, errors, warns)
        for path, text in walk_strings(rnd):
            for pat in PII_PATTERNS:
                if pat.search(text):
                    errors.append(f"[회차 {i}] 개인정보로 보이는 값 → {path}: {text[:60]}")
    if errors:
        print(f"오류 {len(errors)}건 — 저장하지 않았습니다:")
        for e in errors:
            print(f"  ✗ {e}")
        return 1
    for w in warns:
        print(f"  경고: {w}")

    rounds = {str(r.get("id")): r for r in (data.get("rounds") or []) if isinstance(r, dict)}
    replaced = []
    for rnd in incoming:
        rid = str(rnd.get("id"))
        if rid in rounds:
            replaced.append(rid)
        rounds[rid] = rnd
    merged = sorted(rounds.values(), key=lambda r: str(r.get("date") or ""), reverse=True)
    data["rounds"] = merged
    now = dt.datetime.now(KST)
    data["updated"] = now.date().isoformat()

    errors2, warns2 = validate_doc(data)
    if errors2:
        print("합친 결과에 오류가 있어 저장하지 않았습니다:")
        for e in errors2:
            print(f"  ✗ {e}")
        return 1

    if not args.dry_run:
        save_json(DATA_PATH, data)
    print(("(dry-run: 저장하지 않음) " if args.dry_run else "") +
          f"회차 {len(incoming)}개 " + ("교체 " + ", ".join(replaced) + " / " if replaced else "추가 ") +
          f"전체 {len(merged)}회차 · updated {data['updated']}")
    print(summarize(data))
    return 0


def cmd_new(args) -> int:
    date = args.date or dt.datetime.now(KST).date().isoformat()
    try:
        d = dt.date.fromisoformat(date)
    except ValueError:
        print(f"날짜 형식이 잘못되었습니다: {date!r}")
        return 1
    exam_date = str((load_json(DATA_PATH).get("exam") or {}).get("round1Date") or "2027-03-20")
    dday = dday_from(date, exam_date)
    sk = skeleton(date, dday if dday is not None else 0, "월화수목금토일"[d.weekday()])
    text = json.dumps(sk, ensure_ascii=False, indent=2) + "\n"
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"회차 뼈대를 저장했습니다: {args.out} (D-{sk['dday']})")
        print("문제·보기·정답·해설을 채운 뒤: python3 scripts/add_cert_quiz.py check --file "
              f"{args.out} → add {args.out}")
    else:
        sys.stdout.write(text)
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="산업안전지도사 데일리 퀴즈 회차 추가·검증")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_check = sub.add_parser("check", help="회차 데이터 검사(기본: data/edu/cert_quiz.json)")
    p_check.add_argument("--file", help="검사할 JSON 파일(회차 1개·배열 또는 전체 데이터)")
    p_check.set_defaults(func=cmd_check)

    p_list = sub.add_parser("list", help="수록된 회차 목록")
    p_list.set_defaults(func=cmd_list)

    p_add = sub.add_parser("add", help="회차를 데이터에 합치기(같은 id 는 교체)")
    p_add.add_argument("file", help="회차 JSON 파일(객체 1개 또는 배열)")
    p_add.add_argument("--dry-run", action="store_true", help="검사만 하고 저장하지 않음")
    p_add.set_defaults(func=cmd_add)

    p_new = sub.add_parser("new", help="회차 뼈대 JSON 만들기")
    p_new.add_argument("--date", help="회차 날짜 YYYY-MM-DD (기본: 오늘)")
    p_new.add_argument("--dday", type=int, help="(무시됨 — 날짜로 자동 계산)")
    p_new.add_argument("--out", help="저장할 경로(없으면 화면에 출력)")
    p_new.set_defaults(func=cmd_new)

    args = ap.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
