#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
위험성평가 아카데미 콘텐츠 검증기 (2단계 배포 게이트)

  python3 tests/validate_risk_content.py

검사 항목
  1) data/risk/schema/module.schema.json 이 표준 스키마로 존재하고 필수 키를 정의하는지
  2) data/risk/legal-references.json  — 항목별 11필드 100% 구비, id 중복 없음, 날짜·URL 형식
  3) data/risk/modules/*.json         — 표준 스키마 필수 키, 10개 항목 존재
     · legal_refs 11필드 + 레지스트리와 원문 일치
     · cases 9필드
     · quiz 12문항 이상, 보기 4개, 정답 범위
     · slides 14~32장, kind 허용값, 번호 연속, 시간 합계 = 모듈 시간(±0.01)
     · narration 길이·분당 글자수 합리 범위
     · practice 12항목, 근거 id가 레지스트리에 존재
     · summary 체크리스트 10항 이상
  4) data/risk/catalog-risk.json — 4과정 20모듈, 시간 합계, 파일 경로 존재(제작된 모듈)

실패가 있으면 exit code 1.  (배포 전 게이트로 사용)
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RISK = os.path.join(ROOT, "data", "risk")
REG_PATH = os.path.join(RISK, "legal-references.json")
CAT_PATH = os.path.join(RISK, "catalog-risk.json")
SCHEMA_PATH = os.path.join(RISK, "schema", "module.schema.json")
MOD_DIR = os.path.join(RISK, "modules")

REQUIRED_11 = [
    "law", "article", "text_full", "plain", "target", "employer_duty",
    "worker_role", "example", "effective_date", "history", "source_url",
]
CASE_9 = [
    "situation", "hazard", "hazardous_situation", "consequence", "existing_controls",
    "risk_decision", "countermeasures", "residual_risk", "refs",
]
MODULE_KEYS = [
    "schema_version", "id", "course", "no", "level", "title", "minutes", "version",
    "legal_basis_date", "law_effective", "review_status", "objectives", "prerequisites",
    "legal_refs", "theory", "glossary", "cases", "media", "practice", "quiz", "summary", "slides",
]
SLIDE_KINDS = {
    "orient", "objectives", "law", "tech", "scene", "mech1", "mech2", "diagram",
    "pre", "during", "after", "ppe", "case1", "case2", "practice", "checklist", "quiz",
    "theory", "table", "worksheet", "photo", "video", "summary", "lawcard",
}

errors = []
warnings = []


def err(msg):
    errors.append(msg)


def warn(msg):
    warnings.append(msg)


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def is_date(v):
    return isinstance(v, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", v) is not None


def check_schema():
    if not os.path.exists(SCHEMA_PATH):
        err("[schema] module.schema.json 없음")
        return
    s = load(SCHEMA_PATH)
    req = set(s.get("required", []))
    missing = [k for k in MODULE_KEYS if k not in req]
    if missing:
        err("[schema] 표준 스키마 required 에 빠진 키: %s" % ", ".join(missing))
    if "slides" not in s.get("properties", {}):
        err("[schema] properties.slides 정의 없음")


def check_registry():
    if not os.path.exists(REG_PATH):
        err("[legal] legal-references.json 없음")
        return {}
    reg = load(REG_PATH)
    entries = reg.get("entries", [])
    if not entries:
        err("[legal] entries 비어 있음")
        return {}
    ids = {}
    for i, e in enumerate(entries, 1):
        tag = "[legal] %s" % e.get("id", "entry#%d" % i)
        if not e.get("id"):
            err("%s id 없음" % tag)
            continue
        if e["id"] in ids:
            err("%s id 중복" % tag)
        ids[e["id"]] = e
        for f in REQUIRED_11:
            v = e.get(f)
            if v is None or (isinstance(v, str) and not v.strip()):
                err("%s 필수 필드 비어 있음: %s" % (tag, f))
        if not is_date(e.get("effective_date", "")):
            err("%s effective_date 형식 오류: %r" % (tag, e.get("effective_date")))
        if e.get("content_since") and not is_date(e["content_since"]):
            err("%s content_since 형식 오류: %r" % (tag, e.get("content_since")))
        if not str(e.get("source_url", "")).startswith("http"):
            err("%s source_url 형식 오류" % tag)
        if e.get("law_level") not in ("법률", "시행령", "시행규칙", "고시", "지침", "기타"):
            err("%s law_level 값 오류: %r" % (tag, e.get("law_level")))
        if len(str(e.get("plain", ""))) < 20:
            warn("%s plain 이 20자 미만" % tag)
    if len(entries) < 15:
        warn("[legal] 항목 수가 %d개 — A-02 외 모듈 확장 전 최소 15개 권장" % len(entries))
    return ids


def check_module(path, reg_ids):
    mod = load(path)
    name = os.path.basename(path)
    tag = "[module:%s]" % name

    for k in MODULE_KEYS:
        if k not in mod:
            err("%s 필수 키 없음: %s" % (tag, k))
            return

    if mod.get("schema_version") != "1.0":
        err("%s schema_version != 1.0" % tag)
    if not re.fullmatch(r"[A-D]-\d{2}", str(mod.get("id"))):
        err("%s id 형식 오류: %r" % (tag, mod.get("id")))
    if not is_date(mod.get("legal_basis_date", "")):
        err("%s legal_basis_date 형식 오류" % tag)
    for k in ("osh", "rule", "notice"):
        if not mod.get("law_effective", {}).get(k):
            err("%s law_effective.%s 없음" % (tag, k))

    # 1. 교육목표 / 2. 사전지식
    if len(mod.get("objectives", [])) < 3:
        err("%s objectives 3개 미만" % tag)
    if not mod.get("prerequisites"):
        err("%s prerequisites 비어 있음" % tag)

    # 3. 법적 근거 — 11필드 + 레지스트리 대조
    refs = mod.get("legal_refs", [])
    if len(refs) < 3:
        err("%s legal_refs 3개 미만" % tag)
    for r in refs:
        rid = r.get("id", "?")
        for f in REQUIRED_11:
            if not r.get(f):
                err("%s legal_refs[%s].%s 비어 있음" % (tag, rid, f))
        if rid in reg_ids:
            src = reg_ids[rid]
            for f in ("law", "article", "text_full", "plain", "effective_date", "source_url"):
                if r.get(f) != src.get(f):
                    err("%s legal_refs[%s].%s 가 레지스트리와 불일치" % (tag, rid, f))
        else:
            err("%s legal_refs[%s] 가 레지스트리에 없음" % (tag, rid))

    # 4. 상세 이론
    theory = mod.get("theory", [])
    if len(theory) < 3:
        err("%s theory 섹션 3개 미만" % tag)
    for t in theory:
        if not t.get("h2") or not t.get("paras"):
            err("%s theory 섹션에 h2/paras 누락" % tag)

    # 5. 전문용어
    if len(mod.get("glossary", [])) < 8:
        err("%s glossary 8개 미만" % tag)

    # 6. 현장 사례 — 9필드
    cases = mod.get("cases", [])
    if len(cases) < 2:
        err("%s cases 2건 미만" % tag)
    for i, c in enumerate(cases, 1):
        for f in CASE_9:
            if not c.get(f):
                err("%s cases#%d 9필드 누락: %s" % (tag, i, f))
        if c.get("case_type") not in ("가상(교육용)", "실제 사례", "공개 자료 인용"):
            err("%s cases#%d case_type 값 오류" % (tag, i))

    # 7. 시각 자료
    media = mod.get("media", [])
    if not media:
        err("%s media 비어 있음" % tag)
    for m in media:
        if m.get("type") not in ("photo", "diagram", "video"):
            err("%s media type 오류: %r" % (tag, m.get("type")))
        if not m.get("alt") or not m.get("caption") or not m.get("verify_note"):
            err("%s media alt/caption/verify_note 누락" % tag)

    # 8. 실습
    pr = mod.get("practice", {})
    if pr.get("type") not in ("select", "short", "table", "worksheet", "photo", "video"):
        err("%s practice.type 값 오류" % tag)
    items = pr.get("items", [])
    if len(items) < 5:
        err("%s practice.items 5개 미만" % tag)
    verdicts = {}
    for it in items:
        for f in ("no", "situation", "answer", "refs", "explain"):
            if f not in it or it.get(f) in (None, "", []):
                err("%s practice item %s 필드 누락: %s" % (tag, it.get("no", "?"), f))
        verdicts[it.get("answer")] = verdicts.get(it.get("answer"), 0) + 1
        for rid in it.get("refs", []):
            if rid not in reg_ids:
                err("%s practice item %s 근거 id 미등록: %s" % (tag, it.get("no"), rid))
    if verdicts.get("위반") and not verdicts.get("적법"):
        warn("%s practice 판정이 전부 '위반' — 적법 사례를 섞어 판별력을 높이세요" % tag)
    if len(pr.get("rubric", [])) < 3:
        err("%s practice.rubric 3개 미만" % tag)

    # 9. 시험문제
    quiz = mod.get("quiz", [])
    if len(quiz) < 12:
        err("%s quiz 12문항 미만(현재 %d)" % (tag, len(quiz)))
    seen = set()
    for i, q in enumerate(quiz, 1):
        if not q.get("q") or len(q.get("o", [])) != 4:
            err("%s quiz#%d 문항 또는 보기 4개 오류" % (tag, i))
        if not isinstance(q.get("a"), int) or not 0 <= q["a"] <= 3:
            err("%s quiz#%d 정답 인덱스 오류" % (tag, i))
        if not q.get("x") or len(q["x"]) < 20:
            err("%s quiz#%d 해설 부족" % (tag, i))
        if q.get("q") in seen:
            err("%s quiz#%d 문항 중복" % (tag, i))
        seen.add(q.get("q"))
        if q.get("level") not in ("basic", "practitioner", "advanced"):
            err("%s quiz#%d level 값 오류" % (tag, i))

    # 10. 요약·체크리스트
    sm = mod.get("summary", {})
    if len(sm.get("key_points", [])) < 4:
        err("%s summary.key_points 4개 미만" % tag)
    if len(sm.get("field_checklist", [])) < 10:
        err("%s summary.field_checklist 10개 미만(현재 %d)" % (tag, len(sm.get("field_checklist", []))))

    # slides
    slides = mod.get("slides", [])
    if not (14 <= len(slides) <= 32):
        err("%s slides 장수 오류(%d)" % (tag, len(slides)))
    total = 0.0
    chars = 0
    for i, s in enumerate(slides, 1):
        if s.get("no") != i:
            err("%s slides 번호 불연속: %d번째 no=%r" % (tag, i, s.get("no")))
        if s.get("kind") not in SLIDE_KINDS:
            err("%s slides#%d kind 미허용: %r" % (tag, i, s.get("kind")))
        if not isinstance(s.get("board"), dict):
            err("%s slides#%d board 객체 아님" % (tag, i))
        n = s.get("narration", "")
        if len(n) < 150:
            err("%s slides#%d narration 150자 미만(%d)" % (tag, i, len(n)))
        total += float(s.get("minutes", 0) or 0)
        chars += len(n)
    if abs(total - float(mod.get("minutes", 0))) > 0.01:
        err("%s 슬라이드 시간 합계 %.2f != 모듈 시간 %s" % (tag, total, mod.get("minutes")))
    cpm = chars / max(1.0, total)
    if not (80 <= cpm <= 220):
        warn("%s 나레이션 분당 글자수 %.0f — 기존 LMS 기준 약 150자/분" % (tag, cpm))

    kinds = sorted({s.get("kind") for s in slides})
    print("  - %s: %d장 / %.1f분 / 나레이션 %d자(%.0f자/분) / 근거 %d / 문제 %d / 사례 %d / kind=%s"
          % (mod.get("id"), len(slides), total, chars, cpm, len(refs), len(quiz), len(cases), ",".join(kinds)))


def check_catalog():
    if not os.path.exists(CAT_PATH):
        err("[catalog] catalog-risk.json 없음")
        return
    cat = load(CAT_PATH)
    courses = cat.get("courses", [])
    if len(courses) != 4:
        err("[catalog] 과정이 4개가 아님(%d)" % len(courses))
    mods = []
    mins = 0
    for c in courses:
        cm = sum(m["minutes"] for m in c.get("modules", []))
        if cm != c.get("minutes"):
            err("[catalog] %s 모듈 시간 합계 %d != 과정 시간 %s" % (c.get("id"), cm, c.get("minutes")))
        mins += cm
        for m in c.get("modules", []):
            mods.append(m)
            f = os.path.join(ROOT, m["file"])
            if m.get("status") in ("pilot", "published"):
                if not os.path.exists(f):
                    err("[catalog] %s 상태가 %s 인데 파일 없음: %s" % (m["id"], m["status"], m["file"]))
                else:
                    mod = load(f)
                    if mod.get("id") != m["id"]:
                        err("[catalog] %s 파일의 id(%s) 불일치" % (m["id"], mod.get("id")))
                    if int(mod.get("minutes", 0)) != int(m["minutes"]):
                        err("[catalog] %s 시간 불일치(카탈로그 %s / 모듈 %s)" % (m["id"], m["minutes"], mod.get("minutes")))
            elif not m.get("file", "").endswith("%s.json" % m["id"].lower()):
                warn("[catalog] %s 파일 경로 규칙 확인: %s" % (m["id"], m.get("file")))
    if len(mods) != 20:
        err("[catalog] 모듈이 20개가 아님(%d)" % len(mods))
    if mins != 1350:
        err("[catalog] 전체 시간 합계 %d != 1350" % mins)
    if cat.get("totals", {}).get("minutes") != mins:
        err("[catalog] totals.minutes 불일치")
    ids = [m["id"] for m in mods]
    if len(set(ids)) != len(ids):
        err("[catalog] 모듈 id 중복")
    print("  - 과정 4 / 모듈 %d / 합계 %d분(%s)" % (len(mods), mins, cat.get("totals", {}).get("hours_label")))


def main():
    print("위험성평가 아카데미 콘텐츠 검증")
    check_schema()
    reg_ids = check_registry()
    print("  - 법령 레지스트리: %d개 항목" % len(reg_ids))

    mods = sorted(f for f in os.listdir(MOD_DIR) if f.endswith(".json")) if os.path.isdir(MOD_DIR) else []
    if not mods:
        err("[module] data/risk/modules/*.json 없음")
    for f in mods:
        check_module(os.path.join(MOD_DIR, f), reg_ids)

    check_catalog()

    print("")
    for w in warnings:
        print("  ! 경고: " + w)
    if errors:
        print("실패 %d건:" % len(errors))
        for e in errors:
            print("  x " + e)
        return 1
    print("통과 — 오류 0건" + (" / 경고 %d건" % len(warnings) if warnings else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
