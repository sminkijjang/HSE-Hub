#!/usr/bin/env python3
"""HSE-Hub AI JSA — 서버 역할 경계 후보 오프라인 검증 (정적 파서 검증 · 실행 테스트 아님)

    python3 tests/jsa_role_boundary_candidate_check.py

 무엇을 「실제로 실행」하나
   · 이 환경에 이미 설치된 PostgreSQL 파서(pglast, 설치는 하지 않음)로
     후보 SQL · 롤백 SQL · 기준선 SQL 을 실제 PostgreSQL 문법으로 파싱한다(구문 오류면 실패).
   · 파싱된 AST 에서 함수 본문·정책·권한을 읽어 후보의 구조 계약을 확인한다.
   · AST 에서 읽어낸 상수(승인 역할 목록 · 기본 초안 workflow 허용 키)로
     기준선 vs 후보의 결정 매트릭스를 「정적으로 유도」해 출력한다.
   · R2 보완 검사 — RESTRICTIVE UPDATE 의 USING(OLD 행) 판정식 AST, jsa_draft_only_state 의
     CASE 가드 AST, 6 역할 × 6 OLD × 6 NEW = 216조합 진리표 전수, 0행(USING) vs 42501(WITH CHECK)·
     문장 스냅샷 한계 문서·주석 정합을 검사한다.
   · R3 보완 검사 — 후보/롤백 SQL 의 fail-closed 카탈로그 preflight DO 블록이 실제 PostgreSQL 파서와
     PL/pgSQL 파서로 파싱되는지, pg_proc/pg_policy·정의·ACL·정책식·RAISE EXCEPTION 검사, DDL(DROP/CREATE)보다
     preflight 가 먼저인지, 읽기 전용인지, 기대 함수 본문이 실제 함수 정의와 일치하는지, §11.2 순서 교정·
     U02/U17 충돌 시나리오·role-helper 검토 항목 문서 정합을 검사한다.
   · R4 통합 검사 — 누락 의미 속성 7종(proisstrict·proretset·prokind·proparallel·proleakproof·pronargdefaults·
     proargmodes)과 prosecdef=false(SECURITY INVOKER), proconfig 원본 text[] 정확 리터럴, pg_get_expr 원본 문자열
     정확 비교(손실 정규화 토큰 0건), pg_get_functiondef 이중 대조, pg_depend 함수 OID, has_function_privilege
     유효 ACL, lower(proname) 대소문자 변형 차단, 기대 본문 정확 원문, 회귀 5건·중단 메시지 가독성 문서 정합을 검사한다.
     실제 PostgreSQL/PGlite 엔진 실행은 하지 않는다(새 패키지 설치 금지).

 무엇을 「실행하지 않았나」 (아래 Unexecuted 섹션에 그대로 출력)
   · 실제 PostgreSQL 엔진에서의 RLS · 함수 실행 테스트. 이 환경에는 PostgreSQL 서버가 없고
     (psql 18.7 클라이언트만 있고 postgres/initdb 서버 바이너리 없음), PGlite 도 설치되어 있지 않다.
     새 패키지 설치가 금지되어 있어 실행하지 못했다. SQLite 는 PostgreSQL RLS · PL/pgSQL · jsonb
     정책을 실행할 수 없으므로 대체 실행으로 쓰지 않는다.
   · 실제 DB · Supabase · 계정 · 자격증명 접속은 0건.

 종료 코드: 실패 1개 이상이면 1, 아니면 0.
"""
import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAND_REL = "supabase/candidates/jsa_documents_role_boundary_candidate.sql"
ROLL_REL = "supabase/candidates/jsa_documents_role_boundary_candidate_rollback.sql"
CAND = ROOT / CAND_REL
ROLL = ROOT / ROLL_REL

# 릴리(Leia) PR #79 R4 독립 대조(#8261802552, #8262201759)가 고정한 7개 blob 핀(앞 8자리).
# 지금 이 저장소의 같은 파일과 blob SHA-1(앞 8자리)·sha256 이 모두 같아야 한다.
BASELINE_PINS = {
    "supabase/jsa_documents.sql": ("2f1bf927", "f9027d4a64346eaca69dff8490ef3224eb9902d70487d7cfdc6428bac2cd6df7"),
    "supabase/jsa_phase5_workflow.sql": ("7b0d0fac", "d9913f96908b1f75a63170487c83048fcbd68f4186d880c13da5340897872015"),
    "supabase/jsa_eval_profiles.sql": ("e9bf8bf4", "7800a8badcfd7c15ff5208dfacd657c3289ecabba283513c5d8b515381c144f5"),
    "supabase/member_roles.sql": ("e0afa925", "93e795a09afcb7ead0a2a84e36307acdc4ec06d7f470503d44086037049cdcd6"),
    "supabase/p0-3-admin-rpc-lock.sql": ("ab4e372a", "6eed46a42efc7d1a6015d100b80e169d315aff5bf15a08291f6f023217959e6e"),
    "supabase/README.md": ("8db267a2", "1b92124bd5896f201ce92b37ffa4d3d23d3909f0ec59982b7b2040235a3a1904"),
    "tests/risk_sql_test.mjs": ("dfe25789", "fa7ec4ec93b2ae23cc4df9d15a3a9dd55302df4b9197cc8e3a1c01a6f2aa4f4e"),
}

CAND_FUNCS = {"jsa_confirmed_role", "jsa_draft_only_state"}
CAND_POLICIES = {"jsa_documents_role_boundary_insert", "jsa_documents_role_boundary_update"}
BASE_POLICIES = {
    "jsa_documents_select_own",
    "jsa_documents_insert_own",
    "jsa_documents_update_own",
    "jsa_documents_delete_own",
}
# 승인 역할 3종은 이 경계에서 동등하다(모두 「확인된 역할」).
UNCONFIRMED_ROLES = {None, "NO_PROFILE", "pending", "suspended"}


def load_pglast():
    try:
        import pglast  # noqa: F401
        from pglast import ast
        from pglast.stream import RawStream
    except ImportError as e:  # pragma: no cover
        print("pglast 없음 — PostgreSQL 파서 검증을 실행할 수 없습니다:", e)
        sys.exit(2)
    return pglast, ast, RawStream


pglast, ast, RawStream = load_pglast()

passed = 0
failed = 0
failures = []


def check(label, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print("  ✔ " + label + (" — " + detail if detail else ""))
    else:
        failed += 1
        failures.append(label + (" — " + detail if detail else ""))
        print("  ✘ " + label + (" — " + detail if detail else ""))
    return bool(cond)


def section(title):
    print("\n■ " + title)


def blob_sha1(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def walk(node):
    """pglast AST 노드를 재귀 순회."""
    if isinstance(node, ast.Node):
        yield node
        for name in node.__slots__:
            yield from walk(getattr(node, name, None))
    elif isinstance(node, (list, tuple)):
        for x in node:
            yield from walk(x)


def names_of(node):
    return [n.sval for n in node]


def is_boundary_or(node):
    """R2 판정식 AST 확인: OR( public.jsa_confirmed_role() IS NOT NULL,
    public.jsa_draft_only_state(status, workflow) ) — USING·WITH CHECK 공통."""
    if not isinstance(node, ast.BoolExpr) or int(node.boolop) != 1:  # OR_EXPR
        return False
    args = list(node.args or [])
    if len(args) != 2:
        return False

    def is_role_not_null(x):
        if not isinstance(x, ast.NullTest) or int(x.nulltesttype) != 1 or bool(x.argisrow):
            return False  # 1 = IS_NOT_NULL
        fc = x.arg
        return (isinstance(fc, ast.FuncCall)
                and [s.sval for s in fc.funcname] in (["public", "jsa_confirmed_role"], ["jsa_confirmed_role"])
                and not (fc.args or []))

    def is_draft_call(x):
        if not isinstance(x, ast.FuncCall):
            return False
        if [s.sval for s in x.funcname] not in (["public", "jsa_draft_only_state"], ["jsa_draft_only_state"]):
            return False
        fargs = list(x.args or [])
        if len(fargs) != 2:
            return False
        cols = []
        for f in fargs:
            if isinstance(f, ast.ColumnRef) and len(f.fields) == 1 and isinstance(f.fields[0], ast.String):
                cols.append(f.fields[0].sval)
            else:
                return False
        return cols == ["status", "workflow"]

    a, b = args
    return (is_role_not_null(a) and is_draft_call(b)) or (is_role_not_null(b) and is_draft_call(a))


# ══════════════════════════════════════════════════════════════ 1. 핀 고정
section("1. 기준선 핀 — 릴리 PR #79 R4 대조 7개 blob 과 일치하는가")
for rel, (blob8, sha) in BASELINE_PINS.items():
    p = ROOT / rel
    if not p.exists():
        check(rel + " 존재", False, "파일 없음")
        continue
    data = p.read_bytes()
    check(
        rel,
        blob_sha1(data)[:8] == blob8 and sha256(data) == sha,
        "blob " + blob_sha1(data)[:8] + " / sha256 " + sha256(data)[:12] + "…",
    )
check("후보 SQL 파일 존재", CAND.exists(), CAND_REL)
check("롤백 SQL 파일 존재", ROLL.exists(), ROLL_REL)


# ══════════════════════════════════════════════════════════════ 2. 문법 파싱
section("2. 실제 PostgreSQL 파서(pglast)로 SQL 구문 검증")
cand_text = CAND.read_text(encoding="utf-8")
roll_text = ROLL.read_text(encoding="utf-8")
try:
    cand_stmts = [r.stmt for r in pglast.parse_sql(cand_text)]
    check("후보 SQL 파싱 성공", True, f"{len(cand_stmts)}개 문장")
except Exception as e:  # pragma: no cover
    cand_stmts = []
    check("후보 SQL 파싱 성공", False, str(e).splitlines()[0])
try:
    roll_stmts = [r.stmt for r in pglast.parse_sql(roll_text)]
    check("롤백 SQL 파싱 성공", True, f"{len(roll_stmts)}개 문장")
except Exception as e:  # pragma: no cover
    roll_stmts = []
    check("롤백 SQL 파싱 성공", False, str(e).splitlines()[0])

base_docs_stmts = [r.stmt for r in pglast.parse_sql((ROOT / "supabase/jsa_documents.sql").read_text(encoding="utf-8"))]
base_p5_stmts = [r.stmt for r in pglast.parse_sql((ROOT / "supabase/jsa_phase5_workflow.sql").read_text(encoding="utf-8"))]
base_eval_stmts = [r.stmt for r in pglast.parse_sql((ROOT / "supabase/jsa_eval_profiles.sql").read_text(encoding="utf-8"))]
check("기준선 jsa_documents.sql 파싱 성공", len(base_docs_stmts) > 0, f"{len(base_docs_stmts)} 문장")
check("기준선 jsa_phase5_workflow.sql 파싱 성공", len(base_p5_stmts) > 0, f"{len(base_p5_stmts)} 문장")
check("기준선 jsa_eval_profiles.sql 파싱 성공", len(base_eval_stmts) > 0, f"{len(base_eval_stmts)} 문장")


# ══════════════════════════════════════════════════════════════ 3. 후보 문장 목록
section("3. 후보가 바꾸는 객체 — JSA 전용 함수 2개 + RESTRICTIVE 정책 2개만")
cand_types = [type(s).__name__ for s in cand_stmts]
allowed_types = {"TransactionStmt", "DoStmt", "CreateFunctionStmt", "CommentStmt", "GrantStmt", "DropStmt", "CreatePolicyStmt"}
check("허용 문장 종류만 사용", set(cand_types) <= allowed_types, ", ".join(sorted(set(cand_types))))
check("테이블 변경 문장 없음(ALTER/CREATE TABLE·INDEX·TRIGGER·VIEW)", not any(
    t in cand_types for t in ("AlterTableStmt", "CreateStmt", "IndexStmt", "CreateTrigStmt", "ViewStmt", "CreateTableAsStmt")
))
check("데이터 변경(DML) 문장 없음", not any(
    t in cand_types for t in ("InsertStmt", "UpdateStmt", "DeleteStmt", "TruncateStmt")
))
check("트랜잭션 begin…commit 1쌍", [s.kind for s in cand_stmts if isinstance(s, ast.TransactionStmt)] == [0, 2],
      "kind 0=begin, 2=commit")

cand_funcs = [s for s in cand_stmts if isinstance(s, ast.CreateFunctionStmt)]
cand_policies = [s for s in cand_stmts if isinstance(s, ast.CreatePolicyStmt)]
cand_drops = [s for s in cand_stmts if isinstance(s, ast.DropStmt)]
cand_grants = [s for s in cand_stmts if isinstance(s, ast.GrantStmt)]
cand_comments = [s for s in cand_stmts if isinstance(s, ast.CommentStmt)]

check("CREATE OR REPLACE FUNCTION 2개", len(cand_funcs) == 2 and all(f.replace for f in cand_funcs), str(len(cand_funcs)))
check("함수 이름이 JSA 전용 2개와 정확히 일치", {names_of(f.funcname)[-1] for f in cand_funcs} == CAND_FUNCS,
      ", ".join(sorted(names_of(f.funcname)[-1] for f in cand_funcs)))
check("모든 함수가 public 스키마", all(names_of(f.funcname)[0] == "public" for f in cand_funcs))
check("hse_* 공용 함수 대체 없음", not any(names_of(f.funcname)[-1].startswith("hse_") for f in cand_funcs))

check("CREATE POLICY 2개", len(cand_policies) == 2, ", ".join(p.policy_name for p in cand_policies))
check("정책 이름이 후보 전용 2개와 정확히 일치", {p.policy_name for p in cand_policies} == CAND_POLICIES,
      ", ".join(sorted(p.policy_name for p in cand_policies)))
check("정책 대상 테이블은 public.jsa_documents 뿐",
      all((p.table.schemaname, p.table.relname) == ("public", "jsa_documents") for p in cand_policies))
check("기존 정책 4개를 지우거나 다시 만들지 않음",
      not ({p.policy_name for p in cand_policies} & BASE_POLICIES))
drop_names = {o[-1].sval for d in cand_drops if isinstance(d, ast.DropStmt) for o in d.objects}
check("DROP POLICY IF EXISTS 대상은 후보 정책 2개뿐", drop_names == CAND_POLICIES, ", ".join(sorted(drop_names)))
check("DROP 은 모두 IF EXISTS(missing_ok)", all(d.missing_ok for d in cand_drops))
check("DROP 은 모두 정책 객체(removeType 28)", all(int(d.removeType) == 28 for d in cand_drops),
      str([int(d.removeType) for d in cand_drops]))

# 표·시퀀스·타입 등 다른 객체에 대한 GRANT/REVOKE 없음(objtype 19 = FUNCTION)
check("GRANT/REVOKE 4개(함수 EXECUTE 회수·부여만)", len(cand_grants) == 4, str(len(cand_grants)))
check("GRANT/REVOKE 대상은 함수뿐(objtype=19)", all(int(g.objtype) == 19 for g in cand_grants))
check("COMMENT ON FUNCTION 2개", len(cand_comments) == 2 and all(int(c.objtype) == 19 for c in cand_comments))

# 표·다른 테이블 이름이 AST 에 나오는지(주석 제외 — AST 에는 주석이 없다)
rangevars = [n for n in walk(cand_stmts) if isinstance(n, ast.RangeVar)]
top_relnames = {rv.relname for rv in rangevars}
check("정책·DROP 문장이 참조하는 테이블은 jsa_documents 하나", top_relnames == {"jsa_documents"}, ", ".join(sorted(top_relnames)))
check("RangeVar 스키마는 public 뿐", {rv.schemaname for rv in rangevars} == {"public"})

# 주석·달러인용 본문·문자열 리터럴을 걷어낸 「순수 SQL 코드」에 금지 토큰이 없는지
def strip_sql_noncode(sql_text):
    out = "\n".join(line.split("--")[0] for line in sql_text.splitlines())
    out = re.sub(r"\$\$.*?\$\$", " ", out, flags=re.DOTALL)
    out = re.sub(r"'(?:[^']|'')*'", " ", out)
    return out.lower()


code_only = strip_sql_noncode(cand_text)
forbidden = [
    "alter table", "create table", "create trigger", "create index", "create view",
    "insert into", "delete from", "update public.", "truncate",
    "hse_my_role", "hse_is_admin", "hse_can_post", "hse_is_owner", "hse_is_super",
    "risk_", "edu_", "hse_posts", "hse_comments", "jsa_eval_profiles", "jsa_touch_updated_at",
]
hits = [t for t in forbidden if t in code_only]
check("순수 SQL 코드에 금지 토큰 0건(공용 도우미·다른 테이블·jsa_eval_profiles·DDL/DML)", not hits, ", ".join(hits))
check("주석 제외 코드에서 참조 함수는 후보 2개뿐(hse_* 호출 없음)",
      not any(h in code_only for h in ("hse_my_role", "hse_is_admin", "hse_can_post")),
      "hse_* 호출 " + str(sum(code_only.count(h) for h in ("hse_my_role", "hse_is_admin", "hse_can_post"))))


# ══════════════════════════════════════════════════════════════ 4. 함수 계약
section("4. 함수 계약 — 직접 조회 · 폴백 없음 · search_path 고정 · EXECUTE 최소화")
f_by_name = {names_of(f.funcname)[-1]: f for f in cand_funcs}


def opts(fn):
    return {o.defname: o for o in fn.options}


role_fn = f_by_name.get("jsa_confirmed_role")
draft_fn = f_by_name.get("jsa_draft_only_state")
check("jsa_confirmed_role 존재", role_fn is not None)
check("jsa_draft_only_state 존재", draft_fn is not None)

if role_fn is not None:
    o = opts(role_fn)
    check("반환형 text", names_of(role_fn.returnType.names) == ["text"])
    check("LANGUAGE sql", o.get("language") and o["language"].arg.sval == "sql")
    check("STABLE", o.get("volatility") and o["volatility"].arg.sval == "stable")
    check("SECURITY INVOKER 전환(R4, DEFINER 아님)", ("security" not in o) or o["security"].arg.boolval is False)
    check("SECURITY INVOKER 명시(R4)", "security" in o and o["security"].arg.boolval is False)
    sp = o.get("set")
    check("search_path 고정(public, pg_temp)",
          sp is not None and sp.arg.name == "search_path"
          and [a.val.sval for a in sp.arg.args if hasattr(a, "val") and hasattr(a.val, "sval")] == ["public", "pg_temp"])
    body = o["as"].arg[0].sval
    check("인자 없음", len(role_fn.parameters or []) == 0)
    try:
        bstmt = pglast.parse_sql(body)[0].stmt
        check("본문 파싱 성공", True)
    except Exception as e:  # pragma: no cover
        bstmt = None
        check("본문 파싱 성공", False, str(e).splitlines()[0])
    if bstmt is not None:
        nodes = list(walk(bstmt))
        rvs = [n for n in nodes if isinstance(n, ast.RangeVar)]
        check("member_profiles 를 public 스키마로 직접 조회",
              [(rv.schemaname, rv.relname) for rv in rvs] == [("public", "member_profiles")],
              str([(rv.schemaname, rv.relname) for rv in rvs]))
        in_lists = [n for n in nodes if isinstance(n, ast.A_Expr) and int(n.kind) == 6]  # AEXPR_IN
        role_list = set()
        for n in in_lists:
            role_list |= {c.sval for c in walk(n.rexpr) if isinstance(c, ast.String)}
        check("승인 역할 목록 = {member, admin, super_admin}",
              role_list == {"member", "admin", "super_admin"}, ", ".join(sorted(role_list)))
        check("폴백 없음 — COALESCE/CASE 없음", not any(isinstance(n, (ast.CoalesceExpr, ast.CaseExpr)) for n in nodes))
        check("hse_my_role 호출 없음", "hse_my_role" not in body)
        fcs = [[s.sval for s in n.funcname] for n in nodes if isinstance(n, ast.FuncCall)]
        check("auth.uid() 로 요청자 확인", ["auth", "uid"] in fcs, str(fcs))
        check("요청자 user_id 로만 조회(mp.user_id = auth.uid())", any(
            isinstance(n, ast.A_Expr) and int(n.kind) == 0 and names_of(n.name) == ["="]  # AEXPR_OP
            and isinstance(n.lexpr, ast.ColumnRef) and names_of(n.lexpr.fields) == ["mp", "user_id"]
            and isinstance(n.rexpr, ast.FuncCall) and [s.sval for s in n.rexpr.funcname] == ["auth", "uid"]
            for n in nodes
        ))
        check("LIMIT 1", bstmt.limitCount is not None and getattr(getattr(bstmt.limitCount, "val", None), "ival", None) == 1)

if draft_fn is not None:
    o = opts(draft_fn)
    check("반환형 boolean", names_of(draft_fn.returnType.names)[-1] in ("bool", "boolean"), str(names_of(draft_fn.returnType.names)))
    check("LANGUAGE sql", o.get("language") and o["language"].arg.sval == "sql")
    check("STABLE", o.get("volatility") and o["volatility"].arg.sval == "stable")
    check("SECURITY INVOKER(DEFINER 아님·불필요한 권한 없음)", ("security" not in o) or o["security"].arg.boolval is False)
    sp = o.get("set")
    check("search_path 고정(public, pg_temp)",
          sp is not None and sp.arg.name == "search_path"
          and [a.val.sval for a in sp.arg.args if hasattr(a, "val") and hasattr(a.val, "sval")] == ["public", "pg_temp"])
    params = [(p.name, names_of(p.argType.names)) for p in (draft_fn.parameters or [])]
    check("인자 (p_status text, p_workflow jsonb)", params == [("p_status", ["text"]), ("p_workflow", ["jsonb"])], str(params))
    body = o["as"].arg[0].sval
    try:
        bstmt = pglast.parse_sql(body)[0].stmt
        check("본문 파싱 성공", True)
    except Exception as e:  # pragma: no cover
        bstmt = None
        check("본문 파싱 성공", False, str(e).splitlines()[0])
    if bstmt is not None:
        nodes = list(walk(bstmt))
        check("테이블 조회 없음(순수 판정)", not any(isinstance(n, ast.RangeVar) for n in nodes))
        fcs = [[s.sval for s in n.funcname] for n in nodes if isinstance(n, ast.FuncCall)]
        check("jsonb_typeof 사용", ["jsonb_typeof"] in fcs, str(fcs))
        strings = {n.sval for n in nodes if isinstance(n, ast.String)}
        check("'draft' 문자열 비교", "draft" in strings)
        check("'object' 타입 검사", "object" in strings)
        check("빈 객체 '{}' 비교", "{}" in strings)
        minus_keys = set()
        for n in nodes:
            if isinstance(n, ast.A_Expr) and int(n.kind) == 0 and names_of(n.name) == ["-"]:
                if isinstance(n.rexpr, ast.A_Const) and getattr(n.rexpr.val, "sval", None):
                    minus_keys.add(n.rexpr.val.sval)
        benign_keys = minus_keys  # 본문에서 실제로 빼는 키 = 승인 없이 허용되는 namespaced 키
        check("허용 namespaced 키 = {analysis, save} (표시 워크플로 키 author/reviewed/approved/rejected/history 는 제외)",
              benign_keys == {"analysis", "save"}, ", ".join(sorted(benign_keys)))
        check("열 이름 p_status · p_workflow 참조",
              {"p_status", "p_workflow"} <= {n.fields[0].sval for n in nodes
                                             if isinstance(n, ast.ColumnRef) and len(n.fields) == 1
                                             and isinstance(n.fields[0], ast.String)})
        # --- R2: CASE 가드 AST 검증 (비객체 workflow 에서 jsonb 빼기 연산 예외 방지) ---
        tlexpr = bstmt.targetList[0].val if getattr(bstmt, "targetList", None) else None
        case_node = tlexpr if isinstance(tlexpr, ast.CaseExpr) else None
        check("R2 CASE 가드 존재 — 최상위 식이 searched CASE(arg 없음)",
              case_node is not None and case_node.arg is None, type(tlexpr).__name__)
        when_ok = False
        else_ok = False
        subtract_inside_then_only = False
        if case_node is not None:
            whens = list(case_node.args or [])
            if len(whens) == 1:
                w = whens[0]
                wnodes = list(walk(w.expr))
                has_status_eq = any(
                    isinstance(n, ast.A_Expr) and int(n.kind) == 0 and names_of(n.name) == ["="]
                    and isinstance(n.lexpr, ast.ColumnRef) and names_of(n.lexpr.fields) == ["p_status"]
                    and isinstance(n.rexpr, ast.A_Const) and getattr(n.rexpr.val, "sval", None) == "draft"
                    for n in wnodes)
                has_typeof_eq = any(
                    isinstance(n, ast.A_Expr) and int(n.kind) == 0 and names_of(n.name) == ["="]
                    and isinstance(n.lexpr, ast.FuncCall)
                    and [s.sval for s in n.lexpr.funcname] == ["jsonb_typeof"]
                    and isinstance(n.rexpr, ast.A_Const) and getattr(n.rexpr.val, "sval", None) == "object"
                    for n in wnodes)
                and_expr = isinstance(w.expr, ast.BoolExpr) and int(w.expr.boolop) == 0  # AND_EXPR
                when_ok = has_status_eq and has_typeof_eq and and_expr
                else_ok = (isinstance(case_node.defresult, ast.A_Const)
                           and getattr(case_node.defresult.val, "boolval", None) is False)
                then_ids = {id(n) for n in walk(w.result)}
                minus_nodes = [n for n in nodes
                               if isinstance(n, ast.A_Expr) and int(n.kind) == 0 and names_of(n.name) == ["-"]]
                subtract_inside_then_only = bool(minus_nodes) and all(id(n) in then_ids for n in minus_nodes)
        check("R2 CASE WHEN 조건 = p_status = 'draft' AND jsonb_typeof(p_workflow) = 'object'", when_ok)
        check("R2 CASE ELSE false — NULL·비객체도 결정적 false", else_ok)
        check("R2 jsonb 빼기(-) 연산은 CASE THEN 안에만 위치 — 스칼라·배열·NULL 에서 예외 없음",
              subtract_inside_then_only)
    else:
        benign_keys = set()
else:
    benign_keys = set()

# EXECUTE 권한: PUBLIC · anon 회수, authenticated 부여
revokes = [g for g in cand_grants if not g.is_grant]
grants = [g for g in cand_grants if g.is_grant]
rev_grantee_sets = []
for g in revokes:
    roles = set()
    for r in g.grantees:
        if r.rolename is None:  # PUBLIC
            roles.add("PUBLIC")
        else:
            roles.add(r.rolename)
    rev_grantee_sets.append((names_of(g.objects[0].objname)[-1], roles, g.privileges is None))
check("REVOKE ALL: PUBLIC·anon 에서 2개 함수 모두 회수",
      sorted((n, tuple(sorted(rs))) for n, rs, allpriv in rev_grantee_sets)
      == sorted([("jsa_confirmed_role", ("PUBLIC", "anon")), ("jsa_draft_only_state", ("PUBLIC", "anon"))])
      and all(allpriv for _, _, allpriv in rev_grantee_sets),
      str(rev_grantee_sets))
grant_grantee_sets = []
for g in grants:
    grant_grantee_sets.append((names_of(g.objects[0].objname)[-1],
                               [r.rolename for r in g.grantees],
                               [p.priv_name for p in (g.privileges or [])]))
check("GRANT EXECUTE: authenticated 에게만 2개 함수",
      sorted(grant_grantee_sets) == sorted([
          ("jsa_confirmed_role", ["authenticated"], ["execute"]),
          ("jsa_draft_only_state", ["authenticated"], ["execute"]),
      ]), str(grant_grantee_sets))


# ══════════════════════════════════════════════════════════════ 5. 정책 계약
section("5. 정책 계약 — RESTRICTIVE · authenticated · INSERT WITH CHECK(NEW) · UPDATE USING(OLD)+WITH CHECK(NEW)")
pol_by_name = {p.policy_name: p for p in cand_policies}
for pname, cmd in (("jsa_documents_role_boundary_insert", "insert"), ("jsa_documents_role_boundary_update", "update")):
    p = pol_by_name.get(pname)
    if p is None:
        check(pname + " 존재", False)
        continue
    check(pname + " — cmd=" + cmd, p.cmd_name == cmd, p.cmd_name)
    check(pname + " — RESTRICTIVE(permissive=false)", p.permissive is False, str(p.permissive))
    check(pname + " — TO authenticated", [r.rolename for r in p.roles] == ["authenticated"], str([r.rolename for r in p.roles]))
    wc = RawStream()(p.with_check) if p.with_check is not None else ""
    check(pname + " — WITH CHECK 에 확인된 역할 함수",
          "public.jsa_confirmed_role() IS NOT NULL" in wc, wc)
    check(pname + " — WITH CHECK 에 기본 초안 상태 함수(새 행의 status, workflow)",
          "public.jsa_draft_only_state(status, workflow)" in wc, wc)
    check(pname + " — WITH CHECK 가 OR 로 결합(승인 역할이면 상태 무관 통과)",
          wc.replace("(", "").replace(")", "").strip().upper().startswith("PUBLIC.JSA_CONFIRMED_ROLE IS NOT NULL OR"), wc)
    if cmd == "insert":
        check(pname + " — INSERT 에 USING 없음", p.qual is None, str(p.qual))
    else:
        q = RawStream()(p.qual) if p.qual is not None else ""
        check(pname + " — R2 UPDATE USING 에 확인된 역할 함수",
              "public.jsa_confirmed_role() IS NOT NULL" in q, q)
        check(pname + " — R2 UPDATE USING 에 기본 초안 상태 함수(갱신 전 OLD 행의 status, workflow)",
              "public.jsa_draft_only_state(status, workflow)" in q, q)
        check(pname + " — R2 UPDATE USING 이 OR 로 결합 · WITH CHECK 와 동일 판정식(OLD·NEW 모두 보호)",
              q.replace("(", "").replace(")", "").strip().upper().startswith("PUBLIC.JSA_CONFIRMED_ROLE IS NOT NULL OR")
              and " ".join(q.split()) == " ".join(wc.split()), q)
        check(pname + " — R2 UPDATE USING AST 구조 = OR(확인역할 IS NOT NULL, 기본초안상태(status, workflow))",
              is_boundary_or(p.qual), q)
    check(pname + " — DROP IF EXISTS 가 먼저(멱등)", any(
        d.objects and d.objects[0][-1].sval == pname for d in cand_drops))

# 기준선 정책 특성화(증빙): 기존 4정책은 소유자 조건만 있고 역할 판정이 없다.
base_pols = {p.policy_name: p for p in (s for s in base_docs_stmts if isinstance(s, ast.CreatePolicyStmt))}
check("기준선 정책 4개 이름", set(base_pols) == BASE_POLICIES, ", ".join(sorted(base_pols)))
base_exprs = " ".join(
    (RawStream()(p.qual) if p.qual is not None else "") + " " + (RawStream()(p.with_check) if p.with_check is not None else "")
    for p in base_pols.values())
check("기준선 정책은 user_id = auth.uid() 만 사용(역할 판정 0건)", "member_profiles" not in base_exprs
      and "jsa_confirmed_role" not in base_exprs and "jsa_draft_only_state" not in base_exprs, base_exprs.strip()[:120])
check("기준선 insert/update 정책 모두 with check 에 user_id = auth.uid() 포함",
      all(base_pols[n].with_check is not None and "user_id = auth.uid()" in RawStream()(base_pols[n].with_check)
          for n in ("jsa_documents_insert_own", "jsa_documents_update_own")))
check("기준선 select/delete 정책은 using 에 user_id = auth.uid() 포함",
      all(base_pols[n].qual is not None and "user_id = auth.uid()" in RawStream()(base_pols[n].qual)
          for n in ("jsa_documents_select_own", "jsa_documents_delete_own")))
base_grants = [s for s in base_docs_stmts if isinstance(s, ast.GrantStmt)]
check("기준선 테이블 권한: authenticated CRUD 부여 · anon 전부 회수",
      any(g.is_grant and [r.rolename for r in g.grantees] == ["authenticated"] for g in base_grants)
      and any((not g.is_grant) and [r.rolename for r in g.grantees] == ["anon"] for g in base_grants))
p5_sql = (ROOT / "supabase/jsa_phase5_workflow.sql").read_text(encoding="utf-8")
check("기준선 Phase5 는 status 4값·workflow 컬럼만 추가하고 RLS 정책을 바꾸지 않음",
      "create policy" not in p5_sql.lower() and "drop policy" not in p5_sql.lower()
      and "'reviewed', 'approved', 'rejected'" in p5_sql)
eval_pols = {p.policy_name for p in (s for s in base_eval_stmts if isinstance(s, ast.CreatePolicyStmt))}
check("기준선 jsa_eval_profiles 정책 4개 그대로(후보가 건드리지 않음)", len(eval_pols) == 4
      and not any("jsa_eval_profiles" in names_of(o) for d in cand_drops for o in d.objects))


# ══════════════════════════════════════════════════════════════ 6. 롤백 계약
section("6. 롤백 계약 — 후보가 더한 것만 의존성 역순으로 제거")
roll_types = [type(s).__name__ for s in roll_stmts]
check("롤백 문장 종류 = TransactionStmt·DoStmt·DropStmt 뿐", set(roll_types) == {"TransactionStmt", "DoStmt", "DropStmt"},
      ", ".join(sorted(set(roll_types))))
check("롤백 트랜잭션 begin…commit", [s.kind for s in roll_stmts if isinstance(s, ast.TransactionStmt)] == [0, 2])
r_drops = [s for s in roll_stmts if isinstance(s, ast.DropStmt)]
r_pol = [d for d in r_drops if int(d.removeType) == 28]
r_fn = [d for d in r_drops if int(d.removeType) == 19]  # OBJECT_FUNCTION
check("정책 2개 DROP", {d.objects[0][-1].sval for d in r_pol} == CAND_POLICIES and len(r_pol) == 2)
check("함수 2개 DROP", {names_of(d.objects[0].objname)[-1] for d in r_fn} == CAND_FUNCS and len(r_fn) == 2,
      str([names_of(d.objects[0].objname)[-1] for d in r_fn]))
check("롤백 DROP 모두 IF EXISTS", all(d.missing_ok for d in r_drops))
order = [("policy" if int(d.removeType) == 28 else "function") for d in r_drops]
check("정책 → 함수 순서(의존성 역순)", order == ["policy", "policy", "function", "function"], str(order))
check("롤백은 jsa_documents 정책·JSA 함수 외 대상 없음",
      all((int(d.removeType) == 19 and names_of(d.objects[0].objname)[0] == "public")
          or (int(d.removeType) == 28 and [x.sval for x in d.objects[0]] == ["public", "jsa_documents", d.objects[0][-1].sval])
          for d in r_drops))
check("롤백은 테이블·데이터를 지우지 않음", not any(t in roll_types for t in ("DropTableSpaceStmt", "AlterTableStmt", "DeleteStmt", "UpdateStmt")))
roll_code = strip_sql_noncode(roll_text)
check("롤백 금지 토큰 0건",
      not any(t in roll_code for t in ("drop table", "truncate", "delete from", "alter table", "update public.", "jsa_eval_profiles", "hse_")) and "member_profiles" not in roll_code)


# ══════════════════════════════════════════════════════════════ 6-R3. R3 preflight 계약
section("6-R3. R3 fail-closed 카탈로그 preflight — 후보·롤백 DO 블록 계약")


def do_bodies(stmts):
    out = []
    for s in stmts:
        if isinstance(s, ast.DoStmt):
            for a in s.args or []:
                if a.defname == "as" and isinstance(a.arg, ast.String):
                    out.append(a.arg.sval)
    return out


def normalize_ws(text):
    return re.sub(r"\s+", " ", text).strip()


def sql_literal(s):
    return "'" + s.replace("'", "''") + "'"


def collect_plpgsql(node, key, acc=None):
    if acc is None:
        acc = []
    if isinstance(node, dict):
        for k, v in node.items():
            if k == key:
                acc.append(v)
            collect_plpgsql(v, key, acc)
    elif isinstance(node, list):
        for x in node:
            collect_plpgsql(x, key, acc)
    return acc


def parse_plpgsql_do(body):
    try:
        return pglast.parse_plpgsql("do $$" + body + "$$;"), None
    except Exception as e:  # pragma: no cover
        return None, str(e).splitlines()[0]


def body_is_read_only(body):
    """DO 본문에서 문자열 리터럴·주석을 제거한 뒤 DDL/DML 키워드가 없는지(카탈로그 읽기 전용)."""
    b = re.sub(r"'(?:[^']|'')*'", " ", body)
    b = re.sub(r"--[^\n]*", " ", b)
    return not re.search(r"\b(drop|create|alter|grant|revoke|insert|update|delete|truncate)\b", b, re.I)


cand_dos = do_bodies(cand_stmts)
roll_dos = do_bodies(roll_stmts)
check("후보 SQL에 DO preflight 블록 정확히 1개", len(cand_dos) == 1, str(len(cand_dos)))
check("롤백 SQL에 DO preflight 블록 정확히 1개", len(roll_dos) == 1, str(len(roll_dos)))
cand_do = cand_dos[0] if cand_dos else ""
roll_do = roll_dos[0] if roll_dos else ""

# ① 위치 — begin 직후, 모든 DDL(DROP·CREATE·GRANT·COMMENT)보다 먼저 실행
cand_begin_i = next((i for i, s in enumerate(cand_stmts)
                     if isinstance(s, ast.TransactionStmt) and int(s.kind) == 0), -1)
cand_commit_i = next((i for i, s in enumerate(cand_stmts)
                      if isinstance(s, ast.TransactionStmt) and int(s.kind) == 2), -1)
cand_do_i = next((i for i, s in enumerate(cand_stmts) if isinstance(s, ast.DoStmt)), -1)
cand_ddl_i = min((i for i, s in enumerate(cand_stmts) if isinstance(
    s, (ast.CreateFunctionStmt, ast.CommentStmt, ast.GrantStmt, ast.DropStmt, ast.CreatePolicyStmt))), default=-1)
check("후보: preflight DO 가 begin 직후·트랜잭션 안에서 모든 DDL 보다 먼저 실행",
      cand_begin_i != -1 and cand_do_i == cand_begin_i + 1 and cand_ddl_i != -1 and cand_do_i < cand_ddl_i < cand_commit_i,
      f"begin={cand_begin_i} do={cand_do_i} first_ddl={cand_ddl_i} commit={cand_commit_i}")
check("후보: CREATE OR REPLACE FUNCTION·DROP POLICY IF EXISTS 보다 preflight 가 앞선다",
      cand_do_i < min(i for i, s in enumerate(cand_stmts)
                      if isinstance(s, (ast.CreateFunctionStmt, ast.DropStmt))))

roll_begin_i = next((i for i, s in enumerate(roll_stmts)
                     if isinstance(s, ast.TransactionStmt) and int(s.kind) == 0), -1)
roll_commit_i = next((i for i, s in enumerate(roll_stmts)
                      if isinstance(s, ast.TransactionStmt) and int(s.kind) == 2), -1)
roll_do_i = next((i for i, s in enumerate(roll_stmts) if isinstance(s, ast.DoStmt)), -1)
roll_drop_i = min((i for i, s in enumerate(roll_stmts) if isinstance(s, ast.DropStmt)), default=-1)
check("롤백: preflight DO 가 begin 직후·트랜잭션 안에서 모든 DROP 보다 먼저 실행",
      roll_begin_i != -1 and roll_do_i == roll_begin_i + 1 and roll_drop_i != -1 and roll_do_i < roll_drop_i < roll_commit_i,
      f"begin={roll_begin_i} do={roll_do_i} first_drop={roll_drop_i} commit={roll_commit_i}")

# ② PL/pgSQL 구문 파싱(pglast parse_plpgsql — 실제 PostgreSQL PL/pgSQL 파서)
cand_plp, cand_plp_err = parse_plpgsql_do(cand_do)
roll_plp, roll_plp_err = parse_plpgsql_do(roll_do)
check("후보 preflight DO 본문 PL/pgSQL 구문 파싱 성공(pglast)", cand_plp is not None, cand_plp_err or "")
check("롤백 preflight DO 본문 PL/pgSQL 구문 파싱 성공(pglast)", roll_plp is not None, roll_plp_err or "")

cand_raises = collect_plpgsql(cand_plp or [], "PLpgSQL_stmt_raise")
roll_raises = collect_plpgsql(roll_plp or [], "PLpgSQL_stmt_raise")
check("후보 preflight: RAISE EXCEPTION(ELOG ERROR=21) 전부 exception 레벨",
      len(cand_raises) >= 3 and all(r.get("elog_level") == 21 for r in cand_raises),
      f"{len(cand_raises)}개 레벨={[r.get('elog_level') for r in cand_raises]}")
check("롤백 preflight: RAISE EXCEPTION(ELOG ERROR=21) 전부 exception 레벨",
      len(roll_raises) >= 3 and all(r.get("elog_level") == 21 for r in roll_raises),
      f"{len(roll_raises)}개 레벨={[r.get('elog_level') for r in roll_raises]}")

# ③ 카탈로그·정의·ACL·정책식 점검 항목
REQ_CATALOG_TERMS = [
    "pg_proc", "pg_policy", "pg_class", "pg_namespace", "pg_roles", "pg_language",
    "prosecdef", "prosrc", "proconfig", "proowner", "proacl", "acldefault", "aclexplode",
    "proisstrict", "proretset", "prokind", "proparallel", "proleakproof", "pronargdefaults",
    "proargmodes", "proallargtypes", "proargtypes", "proargnames", "prorettype", "provolatile",
    "prolang", "probin", "prosqlbody", "pg_get_functiondef", "pg_depend", "has_function_privilege",
    "polname", "polrelid", "polpermissive", "polcmd", "polroles", "polqual", "polwithcheck",
    "pg_get_expr", "to_regprocedure",
]
miss_c = [t for t in REQ_CATALOG_TERMS if t not in cand_do]
check("후보 preflight: pg_proc(모든 의미 속성)·pg_depend·유효 ACL·정책식 점검", not miss_c,
      "누락: " + ", ".join(miss_c) if miss_c else "전부 포함")
miss_r = [t for t in REQ_CATALOG_TERMS if t not in roll_do]
check("롤백 preflight: pg_proc(모든 의미 속성)·pg_depend·유효 ACL·정책식 점검", not miss_r,
      "누락: " + ", ".join(miss_r) if miss_r else "전부 포함")

for label, body in (("후보", cand_do), ("롤백", roll_do)):
    low = body.lower()
    check(f"{label} preflight: 3상태 표지(clean initial install · exact known · unexpected · partial) 명시",
          all(t in low for t in ("clean initial install", "exact known", "unexpected", "partial")))
    check(f"{label} preflight: DDL/DML 없음(카탈로그 읽기 전용)", body_is_read_only(body))
    check(f"{label} preflight: RAISE EXCEPTION 으로 중단·변경 0/삭제 0 명시",
          "raise exception" in low and ("변경 0" in body or "삭제 0" in body))
    check(f"{label} preflight: 후보 함수 2개·정책 2개 이름 정확히 참조",
          all(t in body for t in ("jsa_confirmed_role", "jsa_draft_only_state",
                                  "jsa_documents_role_boundary_insert", "jsa_documents_role_boundary_update")))
    check(f"{label} preflight: R4 정확 원본 비교 — proconfig text[]·pg_get_expr 정확 문자열(대소문자·따옴표 보존)·pg_get_functiondef·pg_depend·유효 ACL",
          all(t in body for t in (
              "array['search_path=public, pg_temp']::text[]",
              "((public.jsa_confirmed_role() IS NOT NULL) OR public.jsa_draft_only_state(status, workflow))",
              "((jsa_confirmed_role() IS NOT NULL) OR jsa_draft_only_state(status, workflow))",
              "pg_get_functiondef", "pg_depend", "has_function_privilege",
              "proisstrict", "proretset", "prokind", "proparallel", "proleakproof",
              "pronargdefaults", "proargmodes", "prosecdef", "proallargtypes", "proargnames",
              "array[v_auth]", "privilege_type = 'EXECUTE'", "polpermissive", "polqual", "polwithcheck")))
    check(f"{label} preflight: 손실 정규화 토큰 0건(lower/따옴표·공백·괄호 제거 없음)",
          not any(t in body for t in (
              "lower(pg_get_expr", "regexp_replace(pg_get_expr", "replace(p.proconfig[1]",
              "p.proconfig[1]", "replace(regexp_replace(", "'public.jsa_confirmed_role() is not null",
              "search_path=public,pg_temp")))
    check(f"{label} preflight: 함수명 lower(proname) 대소문자 변형·오버로드 충돌 차단",
          "lower(pp.proname)" in body and "v_variant_cnt <> v_fn_found" in body)
    check(f"{label} preflight: RAISE 메시지에 불일치 항목·기대/실제·다음 조치 포함",
          all(t in body for t in ("불일치 항목", "기대=", "실제=", "다음 조치", "트랜잭션 롤백")))
    check(f"{label} preflight: 3상태 분기 임계값(0/4/불일치) 코드 존재",
          all(t in body for t in ("v_total = 0", "v_total < 4", "v_bad <> ''")))

# ④ preflight 기대 함수 본문 = 후보 SQL 실제 함수 본문(정확 원문, 손실 정규화 없음) — 설치 정의와 검증식의 드리프트 방지
func_bodies_r4 = {}
for f in cand_funcs:
    for o in f.options:
        if o.defname == "as" and o.arg:
            func_bodies_r4[names_of(f.funcname)[-1]] = o.arg[0].sval
SRC_TAGS = {"jsa_confirmed_role": "$src_role$", "jsa_draft_only_state": "$src_draft$"}
ok_c = len(func_bodies_r4) == 2 and all(
    (SRC_TAGS[n] + b + SRC_TAGS[n]) in cand_do for n, b in func_bodies_r4.items())
check("후보 preflight 기대 함수 본문 = 후보 SQL 실제 함수 본문 정확 원문($src_role$/$src_draft$)", ok_c,
      ", ".join(sorted(func_bodies_r4)))
ok_r = len(func_bodies_r4) == 2 and all(
    (SRC_TAGS[n] + b + SRC_TAGS[n]) in roll_do for n, b in func_bodies_r4.items())
check("롤백 preflight 기대 함수 본문 = 후보 SQL 실제 함수 본문 정확 원문($src_role$/$src_draft$)", ok_r,
      ", ".join(sorted(func_bodies_r4)))
check("후보·롤백 preflight 기대 본문 동일(롤백이 후보가 만든 정의만 지우도록)",
      all((SRC_TAGS[n] + b + SRC_TAGS[n]) in cand_do and (SRC_TAGS[n] + b + SRC_TAGS[n]) in roll_do
          for n, b in func_bodies_r4.items()))
check("preflight pg_get_functiondef 기대 템플릿 = PostgreSQL 15~17 출력 형식",
      all(t in cand_do for t in ("'CREATE OR REPLACE FUNCTION public.'", "' RETURNS '", "' LANGUAGE sql'",
                                 "' STABLE'", "' SET search_path TO ''public'', ''pg_temp'''", "'AS $function$'", "'$function$'"))
      and all(t in roll_do for t in ("'CREATE OR REPLACE FUNCTION public.'", "' RETURNS '", "' LANGUAGE sql'",
                                      "' STABLE'", "' SET search_path TO ''public'', ''pg_temp'''", "'AS $function$'", "'$function$'")))

# ⑤ 3상태 판정 모델(정적) — 카탈로그에서 읽은 개수/불일치에 따른 결정

def preflight_decision(found_total, bad_detail, overload):
    if overload:
        return "abort"
    if found_total == 0:
        return "proceed"
    if found_total < 4:
        return "abort"
    if bad_detail:
        return "abort"
    return "proceed"


TRI_STATES = [
    ("clean initial install(0객체)", 0, "", False, "proceed"),
    ("exact known candidate(4객체 일치)", 4, "", False, "proceed"),
    ("partial collision(1~3객체)", 2, "", False, "abort"),
    ("unexpected collision(4객체 중 정의·소유자·ACL·정책식 불일치)", 4, "function jsa_confirmed_role: owner/definition mismatch; ", False, "abort"),
    ("overload collision(같은 이름 다른 시그니처)", 4, "", True, "abort"),
]
check("preflight 3상태 정적 모델 5케이스 — clean·exact 만 진행, partial·unexpected·overload 는 중단",
      all(preflight_decision(n, bad, ov) == want for _, n, bad, ov, want in TRI_STATES)
      and sum(1 for *_, w in TRI_STATES if w == "proceed") == 2)


# ══════════════════════════════════════════════════════════════ 7. 결정 매트릭스(정적 유도)
section("7. 기준선 vs 후보 결정 매트릭스 — AST 에서 읽은 상수로 정적으로 유도(실행 아님)")
APPROVED_ROLES = {"member", "admin", "super_admin"}


def is_confirmed(profile_role):
    return profile_role in APPROVED_ROLES


def draft_only_state(status, wf):
    """후보 함수 jsa_draft_only_state 본문과 같은 판정을 파이썬으로 옮긴 것.
    wf: dict = JSON 객체, list/str/None = 객체 아님."""
    if status != "draft":
        return False
    if not isinstance(wf, dict):
        return False
    return (set(wf.keys()) - benign_keys) == set()


def candidate_insert_ok(profile_role, status, wf):
    """INSERT 는 새 행(NEW)만 검사한다."""
    return is_confirmed(profile_role) or draft_only_state(status, wf)


def r1_update_ok(profile_role, new_state):
    """R1(이전 후보): UPDATE USING true → WITH CHECK(NEW)만 검사."""
    return is_confirmed(profile_role) or draft_only_state(*new_state)


def candidate_update_ok(profile_role, old_state, new_state):
    """R2(현재 후보): UPDATE USING(OLD 행) AND WITH CHECK(NEW 행) 모두 검사."""
    return is_confirmed(profile_role) or (draft_only_state(*old_state) and draft_only_state(*new_state))


# 페르소나: (id, 설명, jwt, member_profiles.role, 행 소유자 여부)
PERSONAS = [
    ("anon", "anon(로그인 세션 없음)", "anon", None, False),
    ("A_member", "회원 A · member(승인)", "authenticated", "member", True),
    ("A_admin", "회원 A · admin(승인)", "authenticated", "admin", True),
    ("A_super", "회원 A · super_admin(승인)", "authenticated", "super_admin", True),
    ("A_pending", "회원 A · pending(승인대기)", "authenticated", "pending", True),
    ("A_suspended", "회원 A · suspended(정지)", "authenticated", "suspended", True),
    ("A_noprofile", "회원 A · 프로필 없음(NULL)", "authenticated", "NO_PROFILE", True),
    ("B_member", "회원 B · member(남의 행)", "authenticated", "member", False),
    ("B_pending", "회원 B · pending(남의 행)", "authenticated", "pending", False),
    ("service", "service_role/postgres(신뢰 서비스 역할)", "bypass", None, None),
    ("guest_local", "게스트(브라우저 localStorage만, DB 요청 0)", "none", None, None),
]

# 조작: (id, 종류, 새 status, 새 workflow, 설명)
#   workflow None 은 「객체 아님」을 뜻한다.
OPS = [
    ("O1", "select", None, None, "본인 문서 읽기 fetchRemote select *"),
    ("O2", "insert", "draft", {}, "새 초안 저장(기본값 status=draft, workflow={})"),
    ("O3", "insert", "draft", {"save": {"key": "k"}}, "자동저장(recToRow: workflow.save)"),
    ("O4", "insert", "draft", {"analysis": {"v": 1, "basis": "text"}, "save": {"key": "k"}}, "새 문서 초안 저장(analysis+save)"),
    ("O5", "insert", "reviewed", {"analysis": {"v": 1}, "save": {"key": "k"}}, "검토완료 문서 저장(jsa.js recToRow status=reviewed)"),
    ("O6", "insert", "approved", {"author": "A", "approved": {"by": "A"}, "history": []}, "승인완료 표시로 새 행 저장"),
    ("O7", "insert", "draft", {"history": [], "author": "A"}, "초안이지만 표시 워크플로 키 기록"),
    ("O8", "insert", "draft", None, "workflow 가 JSON 객체가 아님(배열 등)"),
    ("O9", "insert", "draft", {"memo": "x"}, "workflow 에 모르는 최상위 키"),
    ("O10", "update", "draft", {"analysis": {"v": 1}, "save": {"key": "k"}}, "초안 내용 수정·자동저장(CAS update)"),
    ("O11", "update", "reviewed", {"author": "A", "reviewed": {"by": "A"}, "history": [{}]}, "p45 changeStatus: draft→reviewed"),
    ("O12", "update", "approved", {"author": "A", "approved": {"by": "A"}, "history": [{}]}, "p45 changeStatus: reviewed→approved"),
    ("O13", "update", "draft", {"author": "A", "history": [{}]}, "p45 changeStatus: reviewed→draft(이력 기록 포함)"),
    ("O14", "update", "reviewed", {"analysis": {"v": 1}, "save": {"key": "k"}}, "레거시 reviewed 행 내용 수정(상태 유지)"),
    ("O15", "update", "draft", {}, "본인 행의 user_id 를 타인으로 변경 시도"),
    ("O16", "update", "draft", {}, "타인(B)의 행 갱신 시도"),
    ("O17", "delete", None, None, "본인 문서 삭제(상태 무관)"),
    ("O18", "select", None, None, "타인의 행 읽기"),
    ("O19", "update", "draft", {}, "R2 보호(reviewed) 행을 draft+{} 로 초기화(표시 이력 삭제)"),
    ("O20", "update", "draft", {}, "R2 보호(draft+표시 워크플로) 행을 draft+{} 로 초기화"),
    ("O21", "update", "draft", {"analysis": {"v": 1}, "save": {"key": "k"}}, "R2 보호(approved) 행을 기본 초안으로 초기화"),
]

# UPDATE 조작의 갱신 전(OLD) 행 상태 — 명시하지 않은 update 조작은 기본 초안(draft+{})에서 시작한다.
REVIEWED_PROTECTED = ("reviewed", {"author": "A", "reviewed": {"by": "A"}, "history": [{}]})
APPROVED_PROTECTED = ("approved", {"author": "A", "approved": {"by": "A"}, "history": [{}]})
DRAFT_WORKFLOW_PROTECTED = ("draft", {"author": "A", "history": [{}]})
OLD_STATES = {
    "O10": ("draft", {"save": {"key": "k0"}}),
    "O11": ("draft", {"save": {"key": "k0"}}),
    "O12": REVIEWED_PROTECTED,
    "O13": REVIEWED_PROTECTED,
    "O14": ("reviewed", {"analysis": {"v": 1}}),
    "O19": REVIEWED_PROTECTED,
    "O20": DRAFT_WORKFLOW_PROTECTED,
    "O21": APPROVED_PROTECTED,
}


def outcome(policy, pid, jwt, profile_role, owner, op):
    oid, kind, st, wf, _ = op
    if jwt == "none":
        return "변경 없음"
    if jwt == "bypass":
        return "허용"
    if jwt == "anon":
        return "거부"
    # authenticated
    if not owner:
        return "0행·거부"
    if kind in ("select", "delete"):
        return "허용"
    # insert/update on own row
    if oid == "O15":
        return "거부"  # 기존 permissive with check: user_id = auth.uid()
    if policy == "baseline":
        return "허용"
    if kind == "insert":
        return "허용" if candidate_insert_ok(profile_role, st, wf) else "거부"
    old_state = OLD_STATES.get(oid, ("draft", {}))
    return "허용" if candidate_update_ok(profile_role, old_state, (st, wf)) else "거부"


matrix = {}
for pid, desc, jwt, pr, _ in PERSONAS:
    for op in OPS:
        # A_* 는 자기 행을 다룬다 — 단 O16(타인 행 갱신)·O18(타인 행 읽기)은 타인 행 조작.
        # B_* 는 처음부터 남의 행(A 의 행)에 접근하는 페르소나다.
        owner = pid.startswith("A_") and op[0] not in ("O16", "O18")
        matrix[(pid, op[0])] = (outcome("baseline", pid, jwt, pr, owner, op),
                                outcome("candidate", pid, jwt, pr, owner, op))

diff_rows = [(pid, oid, b, c) for (pid, oid), (b, c) in matrix.items() if b != c]
unconfirmed_owner_ids = {"A_pending", "A_suspended", "A_noprofile"}
expected_diff_ops = {"O5", "O6", "O7", "O8", "O9", "O11", "O12", "O13", "O14", "O19", "O20", "O21"}

check("기준선 허용 → 후보 거부로 바뀌는 행 36개(3 미확인 × 12 상태·워크플로 변경 + 보호→초안 초기화)",
      len(diff_rows) == 36, str(len(diff_rows)))
check("바뀐 행은 모두 pending/suspended/프로필없음 × 상태·워크플로 변경 조작",
      all(pid in unconfirmed_owner_ids and oid in expected_diff_ops for pid, oid, _, _ in diff_rows)
      and {(pid, oid) for pid, oid, _, _ in diff_rows}
      == {(p, o) for p in unconfirmed_owner_ids for o in expected_diff_ops})
check("승인 역할 3종(member/admin/super_admin)은 기준선·후보 모두 동일(기능 저하 0)",
      all(matrix[(p, op[0])] == matrix[("A_member", op[0])]
          for p in ("A_admin", "A_super") for op in OPS)
      and all(matrix[(p, o[0])] == ("허용", "허용")
              for p in ("A_member", "A_admin", "A_super") for o in OPS if o[0] not in ("O15", "O16", "O18")))
check("승인 역할은 상태·워크플로 조작·보호→초안 초기화(O5~O9·O11~O14·O19~O21) 모두 후보에서도 허용",
      all(matrix[("A_member", oid)][1] == "허용" for oid in expected_diff_ops))
check("미확인 역할도 초안 저장·자동저장·수정·읽기·삭제(O1·O2·O3·O4·O10·O17)는 후보에서 허용",
      all(matrix[(p, oid)][1] == "허용" for p in unconfirmed_owner_ids for oid in ("O1", "O2", "O3", "O4", "O10", "O17")))
check("미확인 역할은 상태·워크플로 변경·보호→초안 초기화(O5~O9·O11~O14·O19~O21) 후보에서 전부 거부",
      all(matrix[(p, oid)][1] == "거부" for p in unconfirmed_owner_ids for oid in expected_diff_ops))
check("workflow 에 모르는 키(O9)·비객체(O8)·표시 워크플로 키(O7)는 fail-closed 로 거부",
      all(matrix[(p, oid)][1] == "거부" for p in unconfirmed_owner_ids for oid in ("O7", "O8", "O9")))
check("타인 행(B_member·B_pending)은 기준선·후보 모두 0행·거부",
      all(matrix[(p, o[0])] == ("0행·거부", "0행·거부") for p in ("B_member", "B_pending") for o in OPS))
check("anon 은 기준선·후보 모두 거부(테이블 권한 회수 그대로)",
      all(matrix[("anon", o[0])] == ("거부", "거부") for o in OPS))
check("service_role/postgres 는 기준선·후보 모두 허용(트리거 없음 → RLS 우회 그대로)",
      all(matrix[("service", o[0])] == ("허용", "허용") for o in OPS))
check("게스트(localStorage)는 DB 요청 0 — 기준선·후보 모두 변경 없음",
      all(matrix[("guest_local", o[0])] == ("변경 없음", "변경 없음") for o in OPS))
check("user_id 변경 시도(O15)는 양쪽 모두 거부", all(matrix[(p, "O15")] == ("거부", "거부")
      for p, _, jwt, _, owner in PERSONAS if jwt == "authenticated" and owner))

print("\n  [매트릭스 — 승인 역할(member/admin/super_admin 공통)]")
for o in OPS:
    print(f"    {o[0]:<4} {o[4]:<52} 기준선={matrix[('A_member', o[0])][0]:<4} 후보={matrix[('A_member', o[0])][1]}")
print("\n  [매트릭스 — pending / suspended / 프로필없음 (차이 나는 행만)]")
for pid in ("A_pending", "A_suspended", "A_noprofile"):
    for pid2, oid, b, c in diff_rows:
        if pid2 == pid:
            desc = next(o[4] for o in OPS if o[0] == oid)
            print(f"    {pid:<12} {oid:<4} {desc:<52} 기준선={b} → 후보={c}")
print("\n  [매트릭스 — 그 밖의 행 요약]")
print("    anon 21조작: 기준선=거부 후보=거부 · B(타인) 21조작: 0행·거부 양쪽 동일")
print("    service_role/postgres: 허용 양쪽 동일 · 게스트 localStorage: DB 요청 0 양쪽 동일")


# ---- R2: 216조합 진리표 (6 역할 × 6 OLD × 6 NEW) ------------------------------
print("\n  [R2 216조합 진리표 — 6 역할 상태 × 6 OLD × 6 NEW (정적 유도 — 실행 아님)]")
TRUTH_ROLES = [
    ("member", True), ("admin", True), ("super_admin", True),
    ("pending", False), ("suspended", False), ("NO_PROFILE", False),
]
TRUTH_STATES = [
    ("S1", "draft", {}, True, "기본 초안 draft+{}"),
    ("S2", "draft", {"analysis": {"v": 1}, "save": {"key": "k"}}, True, "기본 초안 draft+{analysis,save}"),
    ("S3", "draft", {"author": "A", "history": [{}]}, False, "보호 draft+표시 워크플로 키"),
    ("S4", "reviewed", {"author": "A", "reviewed": {"by": "A"}, "history": [{}]}, False, "보호 reviewed"),
    ("S5", "approved", {"author": "A", "approved": {"by": "A"}, "history": [{}]}, False, "보호 approved"),
    ("S6", "rejected", {"author": "A", "rejected": {"by": "A"}, "history": [{}]}, False, "보호 rejected"),
]
check("진리표 6 상태 = 기본 초안 2(S1·S2) + 보호 4(S3~S6)",
      sum(1 for _, st, wf, b, _ in TRUTH_STATES if draft_only_state(st, wf) == b) == 6
      and sum(1 for _, _, _, b, _ in TRUTH_STATES if b) == 2)

truth = {}
for rname, confirmed in TRUTH_ROLES:
    for sid_o, st_o, wf_o, basic_o, _ in TRUTH_STATES:
        for sid_n, st_n, wf_n, basic_n, _ in TRUTH_STATES:
            # 소유자 본인 행 UPDATE 가정 — 기존 permissive(user_id = auth.uid())는 통과.
            base_ok = True  # 기준선은 역할·상태를 보지 않는다
            r1_ok = confirmed or basic_n                       # R1: USING true + WITH CHECK(NEW)
            r2_ok = confirmed or (basic_o and basic_n)         # R2: USING(OLD) + WITH CHECK(NEW)
            truth[(rname, sid_o, sid_n)] = (base_ok, r1_ok, r2_ok)

total_combos = len(truth)
base_n = sum(1 for v in truth.values() if v[0])
r1_n = sum(1 for v in truth.values() if v[1])
r2_n = sum(1 for v in truth.values() if v[2])
diff_r1_r2 = {k for k, v in truth.items() if v[1] and not v[2]}
confirmed_names = {r for r, c in TRUTH_ROLES if c}
unconfirmed_names = {r for r, c in TRUTH_ROLES if not c}
basic_ids = {s for s, _, _, b, _ in TRUTH_STATES if b}
protected_ids = {s for s, _, _, b, _ in TRUTH_STATES if not b}

check("R2 진리표 전체 조합 = 216 (6 역할 × 6 OLD × 6 NEW)", total_combos == 216, str(total_combos))
check("기준선(소유자 permissive만) 허용 = 216/216 — 역할·상태를 보지 않음", base_n == 216, str(base_n))
check("R1 허용 = 144 (확인 역할 108 + 미확인 역할 × OLD 6 × NEW 기본초안 2 = 36)", r1_n == 144, str(r1_n))
check("R2 허용 = 120 (확인 역할 108 + 미확인 역할 × OLD 기본초안 2 × NEW 기본초안 2 = 12)", r2_n == 120, str(r2_n))
check("R1 → R2 차이 = 24 (미확인 역할 3 × 보호 OLD 4 × 기본초안 NEW 2) — 보호→초안 초기화 차단",
      len(diff_r1_r2) == 24
      and diff_r1_r2 == {(r, o, n) for r in unconfirmed_names for o in protected_ids for n in basic_ids},
      str(len(diff_r1_r2)))
check("승인 역할 3종(member/admin/super_admin) 108조합: 기준선·R1·R2 모두 허용(기능 저하 0)",
      sum(1 for k in truth if k[0] in confirmed_names) == 108
      and all(all(v) for k, v in truth.items() if k[0] in confirmed_names))
check("초안 정상 저장(미확인 역할 · OLD 기본초안 → NEW 기본초안, 12조합): 기준선·R1·R2 모두 허용",
      sum(1 for k in truth if k[0] in unconfirmed_names and k[1] in basic_ids and k[2] in basic_ids) == 12
      and all(v[0] and v[1] and v[2] for k, v in truth.items()
              if k[0] in unconfirmed_names and k[1] in basic_ids and k[2] in basic_ids))
check("미확인 역할의 NEW 보호 상태 쓰기(기본초안→보호 24 + 보호→보호 48 = 72조합): 기준선 허용 → R1·R2 거부",
      sum(1 for k in truth if k[0] in unconfirmed_names and k[2] in protected_ids) == 72
      and all(v[0] and not v[1] and not v[2] for k, v in truth.items()
              if k[0] in unconfirmed_names and k[2] in protected_ids))
check("미확인 역할 '보호 OLD → 기본초안 NEW' 초기화(24조합): 기준선·R1 허용 → R2 거부(이번 R2 신규 차단)",
      all(truth[(r, o, n)] == (True, True, False)
          for r in unconfirmed_names for o in protected_ids for n in basic_ids))
check("역할 강등 사례(승인→pending/suspended/프로필없음 후 기존 보호 행, 72조합): R2 UPDATE 전부 거부",
      all(not truth[(r, o, n)][2]
          for r in unconfirmed_names for o in protected_ids for n in basic_ids | protected_ids))

for rname, confirmed in TRUTH_ROLES:
    row = " ".join(
        f"{sid_o}->{sum(1 for sid_n, *_ in TRUTH_STATES if truth[(rname, sid_o, sid_n)][2])}/6"
        for sid_o, *_ in TRUTH_STATES)
    print(f"    {rname:<10} R2 허용(OLD 출발별): {row}")
print(f"    합계: 기준선 {base_n}/216 · R1 {r1_n}/216 · R2 {r2_n}/216 · 차이 {len(diff_r1_r2)}")
print("    R2 차이 24 = 미확인 역할(3) × 보호 OLD(S3~S6, 4) × 기본초안 NEW(S1·S2, 2)")
print("    · 보호 → 초안 초기화: 위 24조합 R1 허용 → R2 0행(USING 필터) 차단")
print("    · 역할 강등: 승인→미확인으로 바뀐 뒤 기존 보호 행은 수정·초기화 모두 차단(읽기·삭제는 그대로)")
print("    · 초안 정상 저장: 미확인 역할도 OLD 기본초안 → NEW 기본초안 12조합은 R2 에서도 허용")


U_TEXT = """  · 이 환경 확인 결과: psql 18.7 클라이언트만 있고 postgres·initdb·pg_ctl 서버 바이너리 없음,
    PGlite(@electric-sql/pglite) 미설치, node_modules 없음, docker/supabase CLI 없음.
    새 패키지 설치 금지 · 실제 DB/자격증명 접속 금지 → 아래는 전부 「미실행」이다.
  · SQLite 는 PostgreSQL RLS 정책·SECURITY DEFINER·jsonb 연산·plpgsql 을 실행하지 못하므로 대체 실행으로 쓰지 않았다.
  · 아래 항목은 PGlite 또는 무료 로컬 PostgreSQL 이 준비된 뒤 합성 격리 DB에서 실행해야 한다:

    [U01] 기준선 jsa_documents.sql + jsa_phase5_workflow.sql + member_roles.sql 적용 → 후보 적용(문법·의존성)
    [U02] clean install → 후보 재적용(멱등) → 롤백 → 정책 6개(permissive 4 + restrictive 2)·함수 2개가 초기 설치 그대로인지 확인 / 재적용 없이 두 번째 적용도 동일. + 의도적으로 충돌하는 함수(같은 이름·시그니처, 다른 정의/소유자/ACL)와 정책(같은 이름, 다른 표현식)을 심은 뒤 후보 적용 → RAISE EXCEPTION abort로 변경 0건(기존 객체 그대로, 정책·함수 추가 없음). + R4 회귀 5건(apply abort): 같은 본문 STRICT(proisstrict=true) 함수 / 따옴표 단일 스키마 search_path="public, pg_temp" / 별도 따옴표 대문자 함수 public."JSA_CONFIRMED_ROLE"() 참조 정책 · 누락 의미 속성 7종(proisstrict·proretset·prokind·proparallel·proleakproof·pronargdefaults·proargmodes) 각각 변조·prosecdef=true(SECURITY DEFINER)·다른 proconfig 원본 배열도 abort · 메시지 불일치 항목/기대/실제/다음 조치 확인
    [U03] anon: select/insert/update/delete 전부 거부(42501)
    [U04] 승인 역할 A(member/admin/super_admin 각각): insert draft·insert reviewed·insert approved·update 상태 전이 전부 허용
    [U05] pending A: insert/update 기본 초안 상태(draft + {} / {save} / {analysis,save}) 허용
    [U06] pending A: insert/update status=reviewed|approved|rejected 거부(신규 행 RLS 위반 42501)
    [U07] suspended A: U05·U06 과 동일 결과
    [U08] 프로필 없는 A: U05·U06 과 동일 결과 (hse_my_role 은 'member' 를 돌려주지만 후보는 거부 — 폴백 미사용 증명)
    [U09] 확인된 A 가 workflow 에 표시 키(reviewed/approved/rejected/author/history) 기록 → 허용
    [U10] pending A 가 draft + workflow {history:[...]} 또는 {알 수 없는 키} 또는 workflow 배열 → 거부(CASE 가드로 예외 없이 false)
    [U11] 타인 B(승인 역할·pending 각각)가 A 행 select/update/delete → 0행
    [U12] A 가 자기 행 user_id 를 B 로 update → 거부(기존 permissive with check, 42501)
    [U13] 승인 역할 A: 레거시 reviewed 행 내용 수정(상태 유지) 허용 / pending A: 같은 시도 0행 필터(USING, SQL 오류 아님) — 레거시 비초안 행은 읽기·삭제만 가능(자동 강등 없음)
    [U14] pending A 본인이 레거시 reviewed 행을 draft+{} 로 초기화 → R2 USING 필터로 0행(미확인 역할 초기화 차단) / 승인 역할 A 는 자기 레거시 reviewed 행을 draft+{} 로 초기화 허용 / 정리는 service_role·postgres 로만
    [U15] service_role 및 postgres(테이블 소유자) 세션: 정책 우회로 상태·워크플로 쓰기 허용(영향 없음)
    [U16] authenticated 의 jsa_confirmed_role() 직접 호출 = 자기 역할만, anon 은 EXECUTE 거부
    [U17] 롤백 실행 → 정책 4개·함수 0개로 복귀, 기준선 동작과 동일 / exact known 설치 상태에서만 삭제되고, 의도적으로 충돌하는 함수·정책(또는 일부만 남은 partial 상태)이 있으면 롤백도 RAISE EXCEPTION abort로 삭제 0건·기존 객체 불변 확인. + R4 회귀(rollback abort·삭제 0건): 같은 본문 STRICT(proisstrict=true) 함수 / 따옴표 단일 스키마 search_path="public, pg_temp" 함수 / 누락 의미 속성 7종 각각 변조·prosecdef=true·대문자 함수 참조 정책
    [U18] 후보 적용 전후 기존 정책 4개 정의(pg_policies) 문자열 동일
    [U19] 게스트(세션 없음) 브라우저 localStorage 문서 저장·열기 — 클라이언트 변경 0, DB 요청 0 (브라우저 테스트)
    [U20] js/jsa.js recToRow(초안·reviewed)와 js/jsa-p45.js changeStatus(4전이) 실제 payload 로 U04~U14 재현

  · 릴리 격리 엔진 참고(#8270102597, R3): U01~U18 중 21/26 PASS·기대 abort 5건 실패(위 R4 회귀 5건),
    U19 브라우저·U20 실제 프런트 payload 재현은 NOT RUN. R4 통합 후보로 전체 U01~U20 재실행을 요청한다."""


# ══════════════════════════════════════════════════════════════ 8. R2 문서·주석 의미 정합
section("8. R2 문서·주석 의미 정합 — USING 0행 vs WITH CHECK 42501 · 스냅샷 한계 · 216 진리표")
docs_text = (ROOT / "docs/jsa-role-boundary-candidate.md").read_text(encoding="utf-8")


def has_terms(text, terms):
    missing = [t for t in terms if t not in text]
    return (not missing), ("누락: " + ", ".join(missing) if missing else "포함")


ok, d = has_terms(cand_text, ["USING", "WITH CHECK", "OLD", "NEW", "42501", "0행", "CASE", "스냅샷", "소급"])
check("후보 SQL 주석: USING(OLD)·WITH CHECK(NEW)·0행·42501·CASE 가드·문장 스냅샷·소급 불가 명시", ok, d)
ok, d = has_terms(docs_text, ["0행", "42501", "USING", "WITH CHECK"])
check("문서: USING 필터(0행, SQL 오류 아님)와 WITH CHECK(42501) 분리 기재", ok, d)
ok, d = has_terms(docs_text, ["216", "144", "120", "차이 24"])
check("문서: 216조합 진리표 · R1 144 → R2 120 · 차이 24 기재", ok, d)
ok, d = has_terms(docs_text, ["보호 → 기본 초안", "역할 강등", "초안 정상 저장"])
check("문서: 보호 → 기본 초안 초기화 · 역할 강등 · 초안 정상 저장 케이스 기재", ok, d)
ok, d = has_terms(docs_text, ["문장(statement) 시작", "진행 중인", "소급"])
check("문서: 문장(statement) 시작 역할 스냅샷이 진행 중인 트랜잭션·문장을 소급 취소하지 못함 명시", ok, d)
ok, d = has_terms(docs_text, ["U13", "U14", "초기화 차단"])
check("문서: U13/U14 설명을 R2 「미확인 역할 초기화 차단」 기준으로 갱신", ok, d)
ok, d = has_terms(docs_text, ["R2", "#8262833498"])
check("문서: R2 보완 출처(릴리 #8262833498) 기재", ok and "초기화 차단" in U_TEXT, d)


# ══════════════════════════════════════════════════════════════ 8-R3. R3 문서 의미 정합
section("8-R3. R3 문서 의미 정합 — §11.2 순서 교정 · U02/U17 충돌 시나리오 · role-helper 검토 항목")
check("문서·후보·롤백 주석에 R3 출처(#8264049435) 기재",
      all("#8264049435" in t for t in (docs_text, cand_text, roll_text)))
sec112 = docs_text.split("### 11.2")[1].split("### 11.3")[0] if "### 11.2" in docs_text and "### 11.3" in docs_text else ""
check("§11.2 존재", bool(sec112))
check("§11.2: 격리 엔진 시험 U01~U20 이 운영 승인·SQL Editor 적용보다 먼저",
      bool(sec112) and "U01~U20" in sec112 and "격리" in sec112
      and "운영 승인" in sec112 and "SQL Editor" in sec112
      and sec112.index("U01~U20") < sec112.index("운영 승인") < sec112.index("SQL Editor"))
check("§11.2: 읽기 전용 카탈로그 preflight/롤백 준비 단계가 적용 앞에 기재",
      bool(sec112) and "preflight" in sec112 and "롤백" in sec112
      and sec112.index("preflight") < sec112.index("SQL Editor"))
check("문서에 옛 순서(운영 적용 2단계 → 합성 계정 U01~U18 4단계) 없음",
      "합성 계정으로 U01~U18" not in docs_text and "4. 합성 계정으로" not in docs_text)
ok, d = has_terms(docs_text, ["U02", "U17", "clean install", "멱등", "의도적", "충돌", "변경 0", "삭제 0"])
check("문서: U02/U17 에 clean install → 재적용(멱등) → 롤백 + 의도적 충돌 시 변경 0건 abort 시나리오 기재", ok, d)
ok, d = has_terms(docs_text, ["SECURITY INVOKER", "jsa_confirmed_role", "member_profiles_self_read",
                              "hse_my_role", "auth.uid()", "실행 권한", "상속", "유효 ACL",
                              "#8263470664", "글로벌", "무변경"])
check("문서: SECURITY INVOKER 전환·호출자 member_profiles 본인 행 SELECT RLS·hse_my_role 미사용·유효 ACL(상속)·글로벌 무변경 명시", ok, d)
ok, d = has_terms(docs_text, ["Clean initial install", "Exact known", "Unexpected", "partial", "RAISE EXCEPTION", "fail-closed"])
check("문서: preflight 3상태·RAISE EXCEPTION·fail-closed 기재", ok, d)
ok, d = has_terms(docs_text, ["pg_proc", "pg_policy", "pg_class", "pg_roles", "prosecdef", "prosrc", "proacl", "polpermissive", "polcmd", "polroles", "polqual", "polwithcheck"])
check("문서: preflight 가 점검하는 카탈로그·ACL·정책식 열 기재", ok, d)
ok, d = has_terms(U_TEXT, ["U02", "U17", "의도적", "충돌", "변경 0", "삭제 0"])
check("미실행 목록(U_TEXT): U02/U17 충돌·abort 시나리오 포함", ok, d)


# ══════════════════════════════════════════════════════════════ 8-R4. R4 문서·검사 정합
section("8-R4. R4 통합 정합 — 회귀 5건 · 누락 속성 7종 · 손실 정규화 제거 · SECURITY INVOKER · 메시지 가독성")
check("문서·후보·롤백 주석에 R4 출처(#8264643422·#8270102597·#8270131940) 기재",
      all(t in docs_text for t in ("#8264643422", "#8270102597", "#8270131940"))
      and all(t in cand_text for t in ("#8264643422", "#8270102597", "#8270131940"))
      and all(t in roll_text for t in ("#8264643422", "#8270102597", "#8270131940")))
R4_ATTRS = ["proisstrict", "proretset", "prokind", "proparallel", "proleakproof", "pronargdefaults", "proargmodes"]
ok, d = has_terms(docs_text, R4_ATTRS + ["SECURITY INVOKER", "prosecdef", "proallargtypes", "proargnames",
                                           "pg_get_functiondef", "pg_get_expr", "pg_depend", "has_function_privilege",
                                           "ARRAY['search_path=public, pg_temp']", "손실 정규화", "원본 문자열", "유효 ACL", "상속"])
check("문서: 누락 속성 7종·정확 원본 비교·pg_get_functiondef/pg_get_expr/pg_depend/유효 ACL·손실 정규화 금지 기재", ok, d)
ok, d = has_terms(docs_text, ["STRICT", 'search_path = "public, pg_temp"', 'public."JSA_CONFIRMED_ROLE"()',
                              "R4 회귀 5건", "apply abort", "rollback abort"])
check("문서: R4 회귀 5건(STRICT apply/rollback · 따옴표 단일 스키마 search_path apply/rollback · 대문자 함수 정책 apply) 기재", ok, d)
ok, d = has_terms(docs_text, ["불일치 항목", "기대=", "실제=", "다음 조치", "변경 0건", "삭제 0건"])
check("문서: 중단 메시지에 불일치 항목·기대/실제·다음 조치 기재(뮤즈 #8270131940)", ok, d)
ok, d = has_terms(U_TEXT, ["STRICT", 'search_path="public, pg_temp"', 'public."JSA_CONFIRMED_ROLE"()', "R4 회귀 5건"] + R4_ATTRS)
check("미실행 목록(U_TEXT): R4 회귀 5건·누락 속성 7종 U02/U17 명세 포함", ok, d)
check("후보·롤백 SQL 모두 pg_proc 속성 7종과 prosecdef=false(SECURITY INVOKER) 기대",
      all(t in cand_do for t in R4_ATTRS + ["prosecdef(기대=false(SECURITY INVOKER)"])
      and all(t in roll_do for t in R4_ATTRS + ["prosecdef(기대=false(SECURITY INVOKER)"])
      and "security invoker" in cand_text.lower().split("create or replace function public.jsa_confirmed_role()")[1][:400])
check("문서: SECURITY INVOKER 작동 근거(member_profiles 본인 행 RLS·hse_my_role 미호출·상속 ACL 주의) 기재",
      all(t in docs_text for t in ("member_profiles_self_read", "본인 행만", "호출하지 않는다", "글로벌(공용) 함수 무변경", "역할 상속")))


# ══════════════════════════════════════════════════════════════ 9. 실행하지 못한 테스트
section("9. 실행하지 못한 테스트 (정직 고지) — 실제 PostgreSQL 엔진 없음")
print(U_TEXT)
unexecuted = 20
print(f"\n  미실행 실행 테스트: {unexecuted}건 (위 U01~U20) — 통과로 세지 않았다.")


# ══════════════════════════════════════════════════════════════ 요약
print("\n" + "=" * 72)
print(f"정적 검증 결과: 통과 {passed} · 실패 {failed} (실행 테스트 미실행 {unexecuted}건은 별도)")
if failures:
    print("실패 목록:")
    for f in failures:
        print("  - " + f)
print("=" * 72)
sys.exit(1 if failed else 0)
