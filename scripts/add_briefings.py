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
    "top": 1,                           // 선택, 1~5 이면 '핵심' 표시

    // ── 스키마 v3 신규 13필드 (선택, 없으면 아래 '기본값 파생' 규칙으로 채운다) ──
    "section": "law",                   // law | accident | news
    "docType": "고시개정",               // 법령개정·고시개정·입법예고·행정예고·국회계류·규제개선추진·
                                        // 사고발생·사고후속·해외규제·일반뉴스
    "stage": "시행예정",                 // 시행·시행예정·입법예고·행정예고·국회·발의·심사·추진·점검·
                                        // 감독·마감·수사·조사·판결·해당없음
    "effectiveFrom": "2026-12-19",      // 원문에 날짜가 명시된 경우에만. **추측해서 넣지 말 것**
    "effectiveKind": "시행일",           // 날짜의 종류: 시행일 | 적용일 | 신고·제출 마감일 | 개정안 목표일
                                        // 시행일=규범 자체의 효력 발생일, 적용일=이미 시행 중인 규범의
                                        // 특정 조항·대상에 의무가 적용되는 날, 신고·제출 마감일=신고·공시 기한,
                                        // 개정안 목표일=확정 전 개정안·예고안이 밝힌 목표일
                                        // (없으면 effectiveCertainty 에서 파생하되, 원문 대조 후 고칠 것)
    "effectiveCertainty": "confirmed",  // 확정 여부: confirmed | planned | proposed
                                        // (없으면 effectiveBasis 에서 파생)
    "effectiveBasis": "법령·고시",       // 법령·고시 | 계획·가이드 | 개정안·잠정합의
    "effectivePrecision": "day",        // day | year ("2027년"처럼 연 단위만 명시된 경우 year)
    "effectiveStages": [{"date": "2027-01-28", "note": "안전한일터위원회·포상금"}],
    "needsReview": false,               // 분류가 확실하지 않으면 true
    "accidentId": "ra-20261210-1",      // recentAccidents 에 있는 사고 id (사고 후속·보도)
    "accidentGroupId": "ag-banyan-tree-fire",   // recentAccidents 에 없는 사고의 그룹 키
    "relatedBriefingIds": ["20261014-1"]        // 같은 사안의 다른 브리핑 id
  }
]

같은 날짜·같은 제목(공백/기호 무시) 또는 같은 원문 URL 이 이미 있으면 건너뛴다.
id 는 YYYYMMDD-N 형식으로 자동 부여한다.

■ 신규 필드 기본값 파생 규칙 (v3)
  - 신규 필드는 모두 **선택**이다. 없으면 아래처럼 파생하고 경고를 남긴다(그날 반영이 막히지 않게).
      section   : status 가 사고·판례·조사·수사·판결·감독 → accident / 시행·고시 → law / 그 외 → news
      docType   : section=law → (status=고시 ? 고시개정 : 법령개정)
                  section=accident → (status 가 수사·조사·판결·감독이면 사고후속, 아니면 사고발생)
                  section=news → category=global 이면 해외규제, status=입법예고/행정예고 면 그 값,
                                 status=국회·발의·심사 면 국회계류, status=추진 이면 규제개선추진, 아니면 일반뉴스
      stage     : status 가 입법예고·행정예고·마감·점검·감독·수사·조사·판결이면 그 값,
                  section=law 이면 시행, 아니면 해당없음

■ needsReview 는 파생·불일치가 있으면 **끌 수 없다** (v3 보완)
  - 아래 중 하나라도 해당하면 입력 JSON 에 `needsReview: false` 가 명시돼 있어도 **true 로 강제**하고
    경고에 "true 로 강제했다"고 남긴다(자동 분류를 사람이 검토하지 않은 채 확정으로 내보내지 않기 위함).
      ① section·docType·stage 중 하나라도 status/구조에서 자동 파생됨
      ② effectiveBasis 없이 effectiveFrom 만 있음(→ proposed fail-safe)
      ③ effectiveCertainty 를 effectiveBasis 에서 파생함
      ④ effectiveCertainty 가 effectiveBasis 파생값과 다름(근거 확인 필요)
      ⑤ effectiveKind(날짜 종류)를 effectiveCertainty 에서 파생함
  - 파생·불일치가 없고 `needsReview` 도 없으면 false 다.

■ section ↔ docType ↔ stage 정합성 (v3 보완)
  - 세 필드는 서로 모순될 수 없다. 아래 표를 벗어나면 **오류로 반영을 막는다**(exit 1).
      section=law      → docType 법령개정·고시개정
      section=accident → docType 사고발생·사고후속
      section=news     → docType 입법예고·행정예고·국회계류·규제개선추진·해외규제·일반뉴스·사고후속
      docType 법령개정·고시개정 → stage 시행·시행예정
      docType 입법예고·행정예고 → stage 입법예고·행정예고·심사
      docType 국회계류 → stage 발의·심사·국회 / 규제개선추진 → stage 추진·심사
      docType 해외규제 → stage 시행·시행예정·해당없음
      docType 일반뉴스 → stage 해당없음·점검·감독·마감·추진
      docType 사고발생 → stage 해당없음·조사 / 사고후속 → stage 수사·조사·판결·감독·해당없음
    (section=news 의 사고후속은 사고 조사·감독 결과를 보도한 뉴스 항목이다)
  - `effectiveFrom` 은 **절대 파생하지 않는다**(없으면 null). 원문에 날짜가 없으면 비운다.
  - `effectiveBasis` 없이 `effectiveFrom` 만 오면 basis=null, certainty="proposed", kind="개정안 목표일",
    needsReview=true 로 두고 경고한다(확정으로 보여 주는 쪽의 위험이 더 크므로 '(안)' 표시 + 검토 필요 쪽으로 fail-safe).
  - `effectiveCertainty` 없이 basis 가 오면 basis→certainty 로 파생한다
    (법령·고시→confirmed, 계획·가이드→planned, 개정안·잠정합의→proposed).
  - `effectiveKind`(날짜 종류) 없이 날짜가 오면 certainty 에서 임시 파생한다
    (proposed→개정안 목표일, 그 밖에 계획·가이드→생략) 후 **needsReview=true** + 경고를 남긴다.
    날짜 종류는 문장마다 달라 기계적으로 확정할 수 없으므로, 다음 실행 전에 원문을 보고 채운다.
    (파생값: proposed→개정안 목표일, planned→적용일, confirmed→시행일)
  - `kind="개정안 목표일"` 인데 certainty 가 proposed 가 아니면 오류로 막는다(확정된 목표일은 모순).
  - `effectivePrecision` 없으면 day. `needsReview` 없으면 false. `relatedBriefingIds` 없으면 [].
  - `accidentId` 는 형식(^ra-\\d{8}-\\d+$)과 recentAccidents 존재를 확인하고, 없으면 오류로 반영을 막는다
    (참조 무결성). `relatedBriefingIds` 도 존재하는 id 인지 확인한다.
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

# ── 스키마 v3 ─────────────────────────────────────────────────────────
NEW_FIELD_ORDER = [
    "section", "docType", "stage", "effectiveFrom", "effectiveKind", "effectiveCertainty",
    "effectiveBasis", "effectivePrecision", "effectiveStages", "needsReview", "accidentId",
    "accidentGroupId", "relatedBriefingIds",
]
SECTIONS = {"law", "accident", "news"}
DOC_TYPES = {"법령개정", "고시개정", "입법예고", "행정예고", "국회계류", "규제개선추진",
             "사고발생", "사고후속", "해외규제", "일반뉴스"}
STAGES = {"시행", "시행예정", "입법예고", "행정예고", "국회", "발의", "심사", "추진",
          "점검", "감독", "마감", "수사", "조사", "판결", "해당없음"}
EFFECTIVE_DATE_KINDS = {"시행일", "적용일", "신고·제출 마감일", "개정안 목표일"}
EFFECTIVE_CERTAINTIES = {"confirmed", "planned", "proposed"}
EFFECTIVE_BASES = {"법령·고시", "계획·가이드", "개정안·잠정합의"}
BASIS_TO_CERTAINTY = {"법령·고시": "confirmed", "계획·가이드": "planned", "개정안·잠정합의": "proposed"}
# 날짜 종류 기본 파생(원문 미대조 상태의 임시값) — 파생하면 needsReview 를 켠다
CERTAINTY_TO_DATE_KIND = {"proposed": "개정안 목표일", "planned": "적용일", "confirmed": "시행일"}
SECTION_FROM_STATUS = {"사고": "accident", "판례": "accident", "조사": "accident",
                       "수사": "accident", "판결": "accident", "감독": "accident",
                       "시행": "law", "고시": "law"}
ACCIDENT_STAGE = {"수사", "조사", "판결", "감독"}
STAGE_FROM_STATUS = {"입법예고", "행정예고", "마감", "점검", "감독", "수사", "조사", "판결"}
ACCIDENT_ID_RE = re.compile(r"^ra-\d{8}-\d+$")

# ── section ↔ docType ↔ stage 정합성 표 (교차 검증) ──────────────────
# section 이 가질 수 있는 docType
SECTION_DOC_TYPES = {
    "law": {"법령개정", "고시개정"},
    "accident": {"사고발생", "사고후속"},
    # news 의 사고후속 = 사고 조사·감독 결과를 보도한 뉴스 항목
    "news": {"입법예고", "행정예고", "국회계류", "규제개선추진", "해외규제", "일반뉴스", "사고후속"},
}
# docType 이 가질 수 있는 stage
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


def _is_date(value) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        dt.date.fromisoformat(value)
        return True
    except ValueError:
        return False


def cross_consistency_errors(section, doc, stage, where: str) -> list[str]:
    """section ↔ docType ↔ stage 교차 정합성 위반 목록(빈 목록이면 정상)."""
    errors = []
    if section and doc and section in SECTION_DOC_TYPES and doc not in SECTION_DOC_TYPES[section]:
        errors.append(f"{where} section='{section}' 에 docType='{doc}' 은 허용되지 않습니다 "
                      f"(허용: {', '.join(sorted(SECTION_DOC_TYPES[section]))})")
    if doc and stage and doc in DOC_TYPE_STAGES and stage not in DOC_TYPE_STAGES[doc]:
        errors.append(f"{where} docType='{doc}' 에 stage='{stage}' 는 허용되지 않습니다 "
                      f"(허용: {', '.join(sorted(DOC_TYPE_STAGES[doc]))})")
    return errors


def validate(item: dict, idx: int, accident_ids: set[str], briefing_ids: set[str]) -> list[str]:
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

    # ── v3 신규 필드 검증 ──
    if "section" in item and item["section"] not in SECTIONS:
        errors.append(f"[{idx}] section 은 {sorted(SECTIONS)} 중 하나여야 합니다: {item.get('section')!r}")
    if "docType" in item and item["docType"] not in DOC_TYPES:
        errors.append(f"[{idx}] docType 이 허용값이 아닙니다: {item.get('docType')!r}")
    if "stage" in item and item["stage"] not in STAGES:
        errors.append(f"[{idx}] stage 가 허용값이 아닙니다: {item.get('stage')!r}")
    errors += cross_consistency_errors(item.get("section"), item.get("docType"), item.get("stage"), f"[{idx}]")
    if "effectiveKind" in item and item["effectiveKind"] is not None and item["effectiveKind"] not in EFFECTIVE_DATE_KINDS:
        errors.append(f"[{idx}] effectiveKind(날짜 종류) 는 {sorted(EFFECTIVE_DATE_KINDS)} 중 하나여야 합니다: "
                      f"{item.get('effectiveKind')!r}")
    if "effectiveCertainty" in item and item["effectiveCertainty"] is not None \
            and item["effectiveCertainty"] not in EFFECTIVE_CERTAINTIES:
        errors.append(f"[{idx}] effectiveCertainty 는 {sorted(EFFECTIVE_CERTAINTIES)} 중 하나여야 합니다: "
                      f"{item.get('effectiveCertainty')!r}")
    if item.get("effectiveKind") == "개정안 목표일" and item.get("effectiveCertainty") not in (None, "proposed"):
        errors.append(f"[{idx}] effectiveKind='개정안 목표일' 은 확정 전 날짜이므로 effectiveCertainty='proposed' 여야 합니다: "
                      f"{item.get('effectiveCertainty')!r}")
    if "effectiveBasis" in item and item["effectiveBasis"] is not None and item["effectiveBasis"] not in EFFECTIVE_BASES:
        errors.append(f"[{idx}] effectiveBasis 가 허용값이 아닙니다: {item.get('effectiveBasis')!r}")
    if "effectivePrecision" in item and item["effectivePrecision"] not in (None, "day", "year"):
        errors.append(f"[{idx}] effectivePrecision 은 day | year 여야 합니다: {item.get('effectivePrecision')!r}")
    if item.get("effectiveFrom") is not None and not _is_date(item["effectiveFrom"]):
        errors.append(f"[{idx}] effectiveFrom 은 YYYY-MM-DD 또는 null 이어야 합니다: {item.get('effectiveFrom')!r}")
    if item.get("effectiveFrom") is None and any(
            item.get(k) is not None for k in ("effectiveBasis", "effectiveKind", "effectiveCertainty")):
        errors.append(f"[{idx}] effectiveFrom 이 없으면 effectiveKind·effectiveCertainty·effectiveBasis 도 비워야 합니다.")
    if "effectiveStages" in item:
        stages = item["effectiveStages"]
        if stages is not None:
            if not isinstance(stages, list) or not all(
                    isinstance(s, dict) and _is_date(s.get("date")) and isinstance(s.get("note"), str)
                    for s in stages):
                errors.append(f"[{idx}] effectiveStages 는 [{{date:'YYYY-MM-DD', note:'…'}}] 형식이어야 합니다.")
            else:
                dates = [s["date"] for s in stages]
                if dates != sorted(dates):
                    errors.append(f"[{idx}] effectiveStages 날짜는 오름차순이어야 합니다: {dates}")
    if "needsReview" in item and not isinstance(item["needsReview"], bool):
        errors.append(f"[{idx}] needsReview 는 boolean 이어야 합니다.")
    acc = item.get("accidentId")
    if acc is not None:
        if not isinstance(acc, str) or not ACCIDENT_ID_RE.fullmatch(acc):
            errors.append(f"[{idx}] accidentId 형식이 ra-YYYYMMDD-N 이 아닙니다: {acc!r}")
        elif acc not in accident_ids:
            errors.append(f"[{idx}] accidentId {acc!r} 가 recentAccidents 에 없습니다.")
    grp = item.get("accidentGroupId")
    if grp is not None and not (isinstance(grp, str) and re.fullmatch(r"ag-[a-z0-9\-]+", grp)):
        errors.append(f"[{idx}] accidentGroupId 는 ag-<slug> 형식이어야 합니다: {grp!r}")
    rel = item.get("relatedBriefingIds")
    if rel is not None:
        if not isinstance(rel, list) or not all(isinstance(r, str) for r in rel):
            errors.append(f"[{idx}] relatedBriefingIds 는 문자열 배열이어야 합니다.")
        else:
            unknown = [r for r in rel if r not in briefing_ids]
            if unknown:
                errors.append(f"[{idx}] relatedBriefingIds 에 없는 id 가 있습니다: {unknown}")
    return errors


def derive_fields(item: dict, warnings: list[str], tag: str):
    """신규 13필드 기본값 파생 + 교차 정합성 검사.

    반환: (저장용 dict(고정 순서), 오류 목록)
      - 오류가 있으면 main() 이 반영을 중단한다(exit 1).
      - 파생·basis 불일치가 하나라도 있으면 needsReview 는 입력값과 무관하게 **true 로 강제**한다.
    """
    status = item["status"].strip()
    category = CATEGORY_ALIASES.get(item["category"], item["category"])
    effective_from = item.get("effectiveFrom") or None
    errors: list[str] = []
    review_reasons: list[str] = []
    derived: list[str] = []

    section = item.get("section")
    if not section:
        section = SECTION_FROM_STATUS.get(status, "news")
        derived.append("section")
        warnings.append(f"{tag} section 미지정 → status({status})에서 '{section}' 파생")

    doc = item.get("docType")
    if not doc:
        if section == "law":
            doc = "고시개정" if status == "고시" else "법령개정"
        elif section == "accident":
            doc = "사고후속" if status in ACCIDENT_STAGE else "사고발생"
        elif category == "global":
            doc = "해외규제"
        elif status in ("입법예고", "행정예고"):
            doc = status
        elif status in ("국회", "발의", "심사"):
            doc = "국회계류"
        elif status == "추진":
            doc = "규제개선추진"
        else:
            doc = "일반뉴스"
        derived.append("docType")
        warnings.append(f"{tag} docType 미지정 → '{doc}' 파생")

    stage = item.get("stage")
    if not stage:
        if status in STAGE_FROM_STATUS:
            stage = status
        elif section == "law":
            stage = "시행"
        else:
            stage = "해당없음"
        derived.append("stage")
        warnings.append(f"{tag} stage 미지정 → '{stage}' 파생")

    if derived:
        review_reasons.append("자동 파생(" + "·".join(derived) + ")")
    errors += cross_consistency_errors(section, doc, stage, tag)

    basis = item.get("effectiveBasis") or None
    certainty = item.get("effectiveCertainty") or None
    kind = item.get("effectiveKind") or None
    precision = item.get("effectivePrecision") or None
    needs_review = item.get("needsReview")
    if effective_from:
        if not basis:
            basis = None
            certainty = "proposed"
            if not kind:
                kind = "개정안 목표일"
            review_reasons.append("effectiveBasis 없음")
            warnings.append(f"{tag} effectiveFrom 은 있는데 effectiveBasis 가 없어 certainty='proposed'·"
                            f"kind='{kind}'·needsReview=true 로 두었습니다")
        else:
            if not certainty:
                certainty = BASIS_TO_CERTAINTY[basis]
                review_reasons.append("effectiveCertainty 파생")
            elif certainty != BASIS_TO_CERTAINTY[basis]:
                review_reasons.append("basis·certainty 불일치")
                warnings.append(f"{tag} effectiveCertainty({certainty})가 basis({basis}) 파생값"
                                f"({BASIS_TO_CERTAINTY[basis]})과 다릅니다 — 원문 근거 확인")
        if not kind:
            kind = CERTAINTY_TO_DATE_KIND.get(certainty, "시행일")
            review_reasons.append("effectiveKind 파생")
            warnings.append(f"{tag} effectiveKind(날짜 종류) 미지정 → '{kind}' 로 두었습니다 — 원문 대조 후 확정하세요")
        if kind == "개정안 목표일" and certainty != "proposed":
            errors.append(f"{tag} effectiveKind='개정안 목표일' 은 certainty='proposed' 여야 합니다 "
                          f"(현재 '{certainty}'). 확정된 날짜라면 시행일·적용일을 쓰세요")
        precision = precision or "day"
    else:
        basis = certainty = kind = precision = None

    # needsReview 는 파생·불일치가 있으면 끌 수 없다 (입력값 false 도 true 로 강제)
    if review_reasons:
        if needs_review is False:
            warnings.append(f"{tag} needsReview=false 를 지정했지만 "
                            f"{' · '.join(review_reasons)} 때문에 true 로 강제했습니다")
        needs_review = True
    elif needs_review is None:
        needs_review = False

    return {
        "section": section,
        "docType": doc,
        "stage": stage,
        "effectiveFrom": effective_from,
        "effectiveKind": kind,
        "effectiveCertainty": certainty,
        "effectiveBasis": basis,
        "effectivePrecision": precision,
        "effectiveStages": item.get("effectiveStages") or None,
        "needsReview": bool(needs_review),
        "accidentId": item.get("accidentId") or None,
        "accidentGroupId": item.get("accidentGroupId") or None,
        "relatedBriefingIds": item.get("relatedBriefingIds") or [],
    }, errors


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
    accident_ids = {a.get("id") for a in data.get("recentAccidents", []) if a.get("id")}
    briefing_ids = {b.get("id") for b in briefings if b.get("id")}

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
        errors += validate(item, i, accident_ids, briefing_ids)
    if errors:
        print("검증 실패:\n- " + "\n- ".join(errors), file=sys.stderr)
        return 1

    existing_titles = {(b.get("date"), norm(b.get("title", ""))) for b in briefings}
    existing_urls = {((b.get("source") or {}).get("url") or "").strip() for b in briefings}

    warnings: list[str] = []
    derive_errors: list[str] = []
    added, skipped = [], []
    for item in incoming:
        url = ((item.get("source") or {}).get("url") or "").strip()
        key = (item["date"], norm(item["title"]))
        if key in existing_titles or (url and url in existing_urls):
            skipped.append(item["title"])
            continue
        entry_id = next_id(briefings, item["date"])
        v3, d_errs = derive_fields(item, warnings, tag=f"[{entry_id}]")
        if d_errs:
            derive_errors += d_errs
            continue
        entry = {
            "id": entry_id,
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
        # v3 신규 13필드 — 원본 필드 뒤에 고정 순서로 덧붙인다
        for field in NEW_FIELD_ORDER:
            entry[field] = v3[field]
        briefings.append(entry)
        existing_titles.add(key)
        briefing_ids.add(entry["id"])
        if url:
            existing_urls.add(url)
        added.append(entry)

    if derive_errors:
        print("검증 실패(파생·정합성):\n- " + "\n- ".join(derive_errors), file=sys.stderr)
        return 1

    briefings.sort(key=sort_key, reverse=True)

    now = dt.datetime.now(KST)
    meta = data.setdefault("meta", {})
    meta["dataAsOf"] = now.date().isoformat()
    meta["updatedAt"] = now.replace(microsecond=0).isoformat()
    if meta.get("schemaVersion", 0) < 3:
        warnings.append("meta.schemaVersion 이 3 미만입니다 — v3 마이그레이션 전 데이터에 신규 필드를 쓰고 있습니다")

    if not args.dry_run and added:
        save_json(data_path, data)

    if warnings:
        print("경고:")
        for w in warnings:
            print(f"  ! {w}")
    print(f"추가 {len(added)}건 / 건너뜀 {len(skipped)}건 / 전체 {len(briefings)}건"
          + (" (dry-run: 저장하지 않음)" if args.dry_run else ""))
    for e in added:
        eff = ""
        if e.get("effectiveFrom"):
            eff = f"  시행 {e['effectiveFrom']}({e['effectiveKind']}·{e['effectiveCertainty']})"
        print(f"  + {e['id']}  {e['date']}  [{e['category']}·{e['section']}/{e['docType']}/{e['stage']}]  "
              f"{e['title']}{eff}" + ("  ⚠검토" if e.get("needsReview") else ""))
    for t in skipped:
        print(f"  = 이미 있음: {t}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
