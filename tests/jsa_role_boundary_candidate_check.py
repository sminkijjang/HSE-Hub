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
   · R5 통합 검사 — DDL 직후·COMMIT 전 사후 검증 DO 블록(aclexplode 직접 ACL·has_function_privilege 유효 권한·비슈퍼유저
     역할 순회·역할/기본 권한 무변경), 클린 설치 정적 모델(anon→authenticated 상속·ALTER DEFAULT PRIVILEGES extra_role →
     트랜잭션 롤백·후보 객체 0개), PR #89 workflow.compliance 허용 10키(문자열 값만)·승인/이력 키 차단·중첩 CASE AST,
     보호 OLD 행 → compliance-only 초안 차단 보존, 6역할×기존/신규 payload 27종 매트릭스(162셀×2)·문서 정합을 검사한다.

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
        def op_is(node, op):
            return isinstance(node, ast.A_Expr) and int(node.kind) == 0 and names_of(node.name) == [op]

        def is_col(node, col):
            return isinstance(node, ast.ColumnRef) and names_of(node.fields) == [col]

        def is_str_const(node, val=None):
            if isinstance(node, ast.A_Const):
                s = getattr(node.val, "sval", None)
                return isinstance(s, str) and (val is None or s == val)
            return False

        def is_bool_const(node, val):
            return isinstance(node, ast.A_Const) and getattr(node.val, "boolval", None) is val

        def is_empty_jsonb(node):
            return (isinstance(node, ast.TypeCast) and is_str_const(node.arg, "{}")
                    and names_of(node.typeName.names) == ["jsonb"])

        def subtract_chain(node):
            keys = []
            cur = node
            while op_is(cur, "-") and is_str_const(cur.rexpr):
                keys.append(cur.rexpr.val.sval)
                cur = cur.lexpr
            return cur, keys

        def is_compliance_ref(node):
            return (op_is(node, "->") and is_col(node.lexpr, "p_workflow")
                    and is_str_const(node.rexpr, "compliance"))

        minus_all = [n for n in nodes if op_is(n, "-")]
        minus_lexprs = {id(n.lexpr) for n in minus_all if op_is(n.lexpr, "-")}
        minus_roots = [n for n in minus_all if id(n) not in minus_lexprs]
        top_keys = set()
        comp_keys = set()
        other_chains = 0
        for n in minus_roots:
            base, keys = subtract_chain(n)
            if is_col(base, "p_workflow"):
                top_keys |= set(keys)
            elif is_compliance_ref(base):
                comp_keys |= set(keys)
            else:
                other_chains += 1
        benign_keys = top_keys  # 최상위에서 빼는 키 = 승인 없이 허용되는 최상위 키
        compliance_keys = comp_keys  # compliance 객체에서 빼는 키 = 허용되는 compliance 키
        check("R5 허용 최상위 키 = {analysis, save, compliance} (표시 워크플로 키 author/reviewed/approved/rejected/history 는 제외)",
              benign_keys == {"analysis", "save", "compliance"} and other_chains == 0,
              ", ".join(sorted(benign_keys)))
        check("R5 허용 compliance 키 = PR #89 RA_META_KEYS 10개(raType·raDate·raOwner·raParticipants·raRep·raJoinMethod·raSharePlan·raShareResult·raShareTarget·raImproveDone)",
              compliance_keys == {"raType", "raDate", "raOwner", "raParticipants", "raRep", "raJoinMethod",
                                  "raSharePlan", "raShareResult", "raShareTarget", "raImproveDone"},
              ", ".join(sorted(compliance_keys)) + f" (총 {len(compliance_keys)}개)")
        FORBIDDEN_APPROVAL_KEYS = {"approved", "history", "status", "role", "reviewer", "rejected", "author",
                                   "pending", "signature", "approver", "signed", "deleted"}
        check("승인/반려/결재/이력 키(approved·history·status·role·reviewer·rejected 등)는 최상위·compliance 허용 목록에 0개",
              not (FORBIDDEN_APPROVAL_KEYS & (benign_keys | compliance_keys)),
              ", ".join(sorted(FORBIDDEN_APPROVAL_KEYS & (benign_keys | compliance_keys))))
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

        # --- R5: 중첩 CASE — compliance 만 따로 검증(객체/키/문자열 값), 비객체에서 jsonb 연산·jsonb_each 예외 방지 ---
        nested = None
        if case_node is not None and len(list(case_node.args or [])) == 1:
            res = case_node.args[0].result
            nested = res if isinstance(res, ast.CaseExpr) else None
        check("R5 THEN 안 compliance 분기 = 중첩 searched CASE(arg 없음)",
              nested is not None and nested.arg is None, type(case_node.args[0].result).__name__ if case_node is not None and case_node.args else "none")
        n_when_ok = [False] * 4
        n_def_ok = False
        n_guard_order_ok = False
        if nested is not None:
            nw = list(nested.args or [])

            def neq_empty_chain(expr, base_pred):
                if not op_is(expr, "<>") or not is_empty_jsonb(expr.rexpr):
                    return False
                base, ks = subtract_chain(expr.lexpr)
                return base_pred(base) and bool(ks)

            # 0) 최상위 잔여 키: (p_workflow - analysis - save - compliance) <> '{}'::jsonb THEN false
            if len(nw) >= 1:
                e0 = nw[0].expr
                n_when_ok[0] = (neq_empty_chain(e0, lambda b: is_col(b, "p_workflow"))
                                and is_bool_const(nw[0].result, False))
            # 1) compliance 키가 없으면 true: NOT (p_workflow ? 'compliance')
            if len(nw) >= 2:
                e1 = nw[1].expr
                not_q = (isinstance(e1, ast.BoolExpr) and int(e1.boolop) == 2 and len(list(e1.args or [])) == 1
                         and op_is(e1.args[0], "?") and is_col(e1.args[0].lexpr, "p_workflow")
                         and is_str_const(e1.args[0].rexpr, "compliance"))
                n_when_ok[1] = not_q and is_bool_const(nw[1].result, True)
            # 2) compliance 가 객체가 아니면 false: jsonb_typeof(p_workflow -> 'compliance') <> 'object'
            if len(nw) >= 3:
                e2 = nw[2].expr
                typeof_obj = (op_is(e2, "<>") and isinstance(e2.lexpr, ast.FuncCall)
                              and [s.sval for s in e2.lexpr.funcname] == ["jsonb_typeof"]
                              and len(list(e2.lexpr.args or [])) == 1
                              and is_compliance_ref(e2.lexpr.args[0])
                              and is_str_const(e2.rexpr, "object"))
                n_when_ok[2] = typeof_obj and is_bool_const(nw[2].result, False)
            # 3) compliance 잔여 키(허용 10키 외) <> '{}' THEN false
            if len(nw) >= 4:
                e3 = nw[3].expr
                n_when_ok[3] = (neq_empty_chain(e3, is_compliance_ref)
                                and is_bool_const(nw[3].result, False))
            # ELSE: NOT EXISTS (SELECT 1 FROM jsonb_each(p_workflow -> 'compliance') e(key,value) WHERE jsonb_typeof(e.value) <> 'string')
            d = nested.defresult
            if isinstance(d, ast.BoolExpr) and int(d.boolop) == 2 and len(list(d.args or [])) == 1:
                sl = d.args[0]
                if isinstance(sl, ast.SubLink) and int(sl.subLinkType) == 0:  # EXISTS_SUBLINK
                    sel = sl.subselect
                    rfs = [f for f in (sel.fromClause or []) if isinstance(f, ast.RangeFunction)]
                    fc_ok = False
                    if len(rfs) == 1:
                        fns = rfs[0].functions
                        first = fns[0] if fns else None
                        if isinstance(first, (list, tuple)):
                            first = first[0] if first else None
                        fc = first if isinstance(first, ast.FuncCall) else None
                        fc_ok = (fc is not None and [s.sval for s in fc.funcname] == ["jsonb_each"]
                                 and len(list(fc.args or [])) == 1 and is_compliance_ref(fc.args[0]))
                    wc = sel.whereClause
                    wc_ok = (op_is(wc, "<>") and isinstance(wc.lexpr, ast.FuncCall)
                             and [s.sval for s in wc.lexpr.funcname] == ["jsonb_typeof"]
                             and len(list(wc.lexpr.args or [])) == 1
                             and isinstance(wc.lexpr.args[0], ast.ColumnRef)
                             and names_of(wc.lexpr.args[0].fields) == ["e", "value"]
                             and is_str_const(wc.rexpr, "string"))
                    n_def_ok = fc_ok and wc_ok
            # 순서 보장: 중첩 CASE 는 WHEN 순서대로 평가 — ③ jsonb_typeof(...)=object 검사가 ④ compliance 빼기·ELSE jsonb_each 보다 먼저
            n_guard_order_ok = (len(nw) == 4 and n_when_ok[2] and n_when_ok[3]
                                and nested.args[2].location < nested.args[3].location < (nested.defresult.location or 0))
        check("R5 중첩 CASE ① 최상위 잔여 키(analysis·save·compliance 외) <> '{}' → false", n_when_ok[0])
        check("R5 중첩 CASE ② compliance 키 없음(NOT p_workflow ? 'compliance') → true", n_when_ok[1])
        check("R5 중첩 CASE ③ jsonb_typeof(p_workflow -> 'compliance') <> 'object' → false (비객체 compliance 차단·가드)", n_when_ok[2])
        check("R5 중첩 CASE ④ compliance 잔여 키(허용 10키 외: approved·history·status·role·reviewer·rejected 등) <> '{}' → false", n_when_ok[3])
        check("R5 중첩 CASE ELSE = NOT EXISTS(jsonb_each(compliance) 값 중 jsonb_typeof <> 'string') — 문자열 값만 허용",
              n_def_ok)
        check("R5 중첩 CASE 순서 보장 — ③ compliance 객체 타입 검사가 ④ compliance 키 검사·ELSE jsonb_each 보다 먼저(비객체에서 예외 없음)",
              n_guard_order_ok)
    else:
        benign_keys = set()
        compliance_keys = set()
else:
    benign_keys = set()
    compliance_keys = set()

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
check("후보 SQL에 DO 블록 정확히 2개(R5: 사전 preflight 1 + DDL 이후·COMMIT 전 사후 검증 1)", len(cand_dos) == 2, str(len(cand_dos)))
check("롤백 SQL에 DO preflight 블록 정확히 1개", len(roll_dos) == 1, str(len(roll_dos)))
cand_do = cand_dos[0] if cand_dos else ""
cand_post_do = cand_dos[1] if len(cand_dos) > 1 else ""
roll_do = roll_dos[0] if roll_dos else ""
check("후보 첫 DO = 사전 preflight(clean initial install 표지·v_total=0 조기 반환), 둘째 DO = R5 사후 검증(사후 검증 표지)",
      "clean initial install" in cand_do.lower() and "v_total = 0" in cand_do and "사후" not in cand_do
      and "사후 검증" in cand_post_do and "v_total = 0" not in cand_post_do)

# ① 위치 — begin 직후, 모든 DDL(DROP·CREATE·GRANT·COMMENT)보다 먼저 실행
cand_begin_i = next((i for i, s in enumerate(cand_stmts)
                     if isinstance(s, ast.TransactionStmt) and int(s.kind) == 0), -1)
cand_commit_i = next((i for i, s in enumerate(cand_stmts)
                      if isinstance(s, ast.TransactionStmt) and int(s.kind) == 2), -1)
cand_do_idxs = [i for i, s in enumerate(cand_stmts) if isinstance(s, ast.DoStmt)]
cand_do_i = cand_do_idxs[0] if cand_do_idxs else -1
cand_post_do_i = cand_do_idxs[1] if len(cand_do_idxs) > 1 else -1
cand_ddl_idxs = [i for i, s in enumerate(cand_stmts) if isinstance(
    s, (ast.CreateFunctionStmt, ast.CommentStmt, ast.GrantStmt, ast.DropStmt, ast.CreatePolicyStmt))]
cand_ddl_i = min(cand_ddl_idxs, default=-1)
cand_last_ddl_i = max(cand_ddl_idxs, default=-1)
check("후보: preflight DO 가 begin 직후·트랜잭션 안에서 모든 DDL 보다 먼저 실행",
      cand_begin_i != -1 and cand_do_i == cand_begin_i + 1 and cand_ddl_i != -1 and cand_do_i < cand_ddl_i < cand_commit_i,
      f"begin={cand_begin_i} do={cand_do_i} first_ddl={cand_ddl_i} commit={cand_commit_i}")
check("후보: CREATE OR REPLACE FUNCTION·DROP POLICY IF EXISTS 보다 preflight 가 앞선다",
      cand_do_i < min(i for i, s in enumerate(cand_stmts)
                      if isinstance(s, (ast.CreateFunctionStmt, ast.DropStmt))))
check("후보: R5 사후 검증 DO 가 마지막 DDL(정책 CREATE) 직후·COMMIT 직전 — 같은 트랜잭션 안",
      cand_post_do_i != -1 and cand_last_ddl_i != -1 and cand_post_do_i == cand_last_ddl_i + 1
      and cand_post_do_i == cand_commit_i - 1,
      f"last_ddl={cand_last_ddl_i} post_do={cand_post_do_i} commit={cand_commit_i}")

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
cand_post_plp, cand_post_plp_err = parse_plpgsql_do(cand_post_do)
roll_plp, roll_plp_err = parse_plpgsql_do(roll_do)
check("후보 preflight DO 본문 PL/pgSQL 구문 파싱 성공(pglast)", cand_plp is not None, cand_plp_err or "")
check("후보 R5 사후 검증 DO 본문 PL/pgSQL 구문 파싱 성공(pglast)", cand_post_plp is not None, cand_post_plp_err or "")
check("롤백 preflight DO 본문 PL/pgSQL 구문 파싱 성공(pglast)", roll_plp is not None, roll_plp_err or "")

cand_raises = collect_plpgsql(cand_plp or [], "PLpgSQL_stmt_raise")
roll_raises = collect_plpgsql(roll_plp or [], "PLpgSQL_stmt_raise")
check("후보 preflight: RAISE EXCEPTION(ELOG ERROR=21) 전부 exception 레벨",
      len(cand_raises) >= 3 and all(r.get("elog_level") == 21 for r in cand_raises),
      f"{len(cand_raises)}개 레벨={[r.get('elog_level') for r in cand_raises]}")
check("롤백 preflight: RAISE EXCEPTION(ELOG ERROR=21) 전부 exception 레벨",
      len(roll_raises) >= 3 and all(r.get("elog_level") == 21 for r in roll_raises),
      f"{len(roll_raises)}개 레벨={[r.get('elog_level') for r in roll_raises]}")
post_raises = collect_plpgsql(cand_post_plp or [], "PLpgSQL_stmt_raise")
check("후보 R5 사후 검증: RAISE EXCEPTION(ELOG ERROR=21) 존재·전부 exception 레벨",
      len(post_raises) >= 1 and all(r.get("elog_level") == 21 for r in post_raises),
      f"{len(post_raises)}개 레벨={[r.get('elog_level') for r in post_raises]}")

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


# ══════════════════════════════════════════════════════════════ 6-R5. R5 사후 ACL·유효 권한 검증 계약
section("6-R5. R5 DDL 이후 사후 검증 — 직접 ACL(aclexplode)·유효 권한(has_function_privilege)·역할/기본권한 무변경·클린 설치 롤백")
R5_POST_TERMS = [
    "aclexplode", "acldefault", "has_function_privilege", "pg_roles", "rolsuper", "service_role",
    "anon", "authenticated", "proacl", "is_grantable", "grantee = 0", "grantee = v_anon",
    "privilege_type = 'EXECUTE'", "pg_get_expr", "pg_get_functiondef", "pg_depend", "to_regprocedure",
    "lower(pp.proname)", "jsa_confirmed_role", "jsa_draft_only_state",
    "jsa_documents_role_boundary_insert", "jsa_documents_role_boundary_update", "v_variant_cnt <> 2",
]
miss_p = [x for x in R5_POST_TERMS if x not in cand_post_do]
check("후보 R5 사후 검증: 카탈로그(함수 2·정책 2·pg_get_expr 원본·pg_get_functiondef·pg_depend)·직접 ACL·유효 권한 점검", not miss_p,
      "누락: " + ", ".join(miss_p) if miss_p else "전부 포함")
check("후보 R5 사후 검증: DDL/DML 없음(읽기 전용 — ALTER DEFAULT PRIVILEGES·역할·권한 변경 없음)", body_is_read_only(cand_post_do))
code_low = strip_sql_noncode(cand_text)
check("후보 SQL 순수 코드에 역할·기본 권한·함수/정책 변경(ALTER DEFAULT PRIVILEGES·ALTER/CREATE/DROP ROLE·ALTER FUNCTION/POLICY) 0건",
      not any(x in code_low for x in ("alter default privileges", "alter role", "alter user", "create role", "drop role",
                                      "alter function", "alter policy", "alter table", "set role", "grant role")))
check("후보 R5 사후 검증 RAISE 메시지에 불일치 항목·기대=·실제=·다음 조치·변경 0건(트랜잭션 롤백) 포함",
      all(x in cand_post_do for x in ("불일치 항목", "기대=", "실제=", "다음 조치", "변경 0건(트랜잭션 롤백)",
                                      "트랜잭션 전체가 롤백", "후보 객체 0개")))
check("후보 R5 사후 검증: 직접 ACL — PUBLIC(0)·anon·소유자/authenticated/service_role 외 임의 역할(extra_role 등)·GRANT OPTION 차단",
      all(x in cand_post_do for x in ("a.is_grantable", "a.grantee = 0", "a.grantee = v_anon",
                                      "a.grantee <> p.proowner and a.grantee <> v_auth",
                                      "a.grantee <> v_svc", "a.privilege_type = 'EXECUTE'",
                                      "coalesce(p.proacl, acldefault('f', p.proowner))",
                                      "직접 ACL authenticated EXECUTE")))
check("후보 R5 사후 검증: 유효 권한 — authenticated EXECUTE=true 필수·anon EXECUTE=true 금지(anon→authenticated 상속 포함·v_anon_super 예외)",
      all(x in cand_post_do for x in ("has_function_privilege(v_auth, r.fn_oid, 'EXECUTE')",
                                      "has_function_privilege(v_anon, r.fn_oid, 'EXECUTE')", "v_anon_super",
                                      "anon→authenticated 상속")))
check("후보 R5 사후 검증: 비슈퍼유저 임의 역할(pg_roles 순회) 유효 EXECUTE 차단 — 기본 권한(ALTER DEFAULT PRIVILEGES) extra_role·역할 상속",
      all(x in cand_post_do for x in ("from pg_roles ro", "not ro.rolsuper", "ro.oid <> v_auth",
                                      "ro.oid <> p.proowner", "ro.oid <> v_svc",
                                      "has_function_privilege(ro.oid, r.fn_oid, 'EXECUTE')",
                                      "ALTER DEFAULT PRIVILEGES")))
check("후보 R5 사후 검증 기대 함수 본문도 실제 함수 본문과 정확 원문($src_role$/$src_draft$)",
      all((SRC_TAGS[n] + b + SRC_TAGS[n]) in cand_post_do for n, b in func_bodies_r4.items()),
      ", ".join(sorted(func_bodies_r4)))
check("롤백 SQL 에 R5 사후 검증 DO 없음(삭제만 — 사전 preflight 1개 유지)", len(roll_dos) == 1 and "사후 검증" not in roll_do)


def post_ddl_verdict(direct_acl_bad, anon_effective, other_role_effective, auth_effective=True, policy_bad=False):
    """R5 사후 검증 블록의 판정을 정적으로 옮긴 것. 반환: (판정, 트랜잭션 결과, 잔존 후보 객체 수)."""
    if direct_acl_bad or anon_effective or other_role_effective or not auth_effective or policy_bad:
        return ("abort", "rollback", 0)
    return ("proceed", "commit", 4)


R5_CLEAN_CASES = [
    ("정상 클린 설치(추가 역할·상속·기본 권한 없음)", False, False, False, True, False, ("proceed", "commit", 4)),
    ("anon→authenticated 상속 멤버십(직접 ACL 정상, has_function_privilege(anon)=true) — #8270544494 FAIL 1", False, True, False, True, False, ("abort", "rollback", 0)),
    ("ALTER DEFAULT PRIVILEGES GRANT EXECUTE TO extra_role(직접 ACL extra_role·유효 EXECUTE=true) — #8270544494 FAIL 2", True, False, True, True, False, ("abort", "rollback", 0)),
    ("직접 ACL 은 정상, 다른 비슈퍼유저 역할이 상속으로 유효 EXECUTE=true", False, False, True, True, False, ("abort", "rollback", 0)),
    ("authenticated 유효 EXECUTE 없음", False, False, False, False, False, ("abort", "rollback", 0)),
    ("정책식·참조 함수 OID 불일치", False, False, False, True, True, ("abort", "rollback", 0)),
]
check("R5 클린 설치 정적 모델 6케이스 — 정상만 4객체 잔존(commit), anon 상속·extra_role 기본권한·임의 역할 유효 권한·auth 누락·정책 불일치는 abort → 트랜잭션 롤백(후보 객체 0개)",
      all(post_ddl_verdict(d, a, o, au, pb) == want for _, d, a, o, au, pb, want in R5_CLEAN_CASES)
      and sum(1 for *_, w in R5_CLEAN_CASES if w[0] == "proceed") == 1
      and all(w[2] == 0 for *_, w in R5_CLEAN_CASES if w[0] == "abort"))
check("R5 클린 설치에서 사전 preflight(0객체)는 조기 반환(proceed) — 사후 검증 블록이 유일한 차단 장치",
      preflight_decision(0, "", False) == "proceed")


# ══════════════════════════════════════════════════════════════ 6-R6. R6 함수 인자명 일치 회귀 검사
section("6-R6. R6 회귀 — preflight·postflight·rollback 의 jsa_draft_only_state 기대 인자 문자열 바이트 일치(#8270900606)")


def _tuple_fields_after(body, anchor):
    """anchor 뒤부터 괄호 깊이 0 의 쉼표로 나눈 SQL VALUES 필드 원문(작은따옴표 문자열 내부 쉼표·괄호는 무시)."""
    if anchor not in body:
        return []
    i = body.index(anchor) + len(anchor)
    fields, cur, depth, in_q = [], [], 0, False
    while i < len(body):
        ch = body[i]
        if in_q:
            cur.append(ch)
            if ch == "'":
                if i + 1 < len(body) and body[i + 1] == "'":
                    cur.append("'")
                    i += 2
                    continue
                in_q = False
        elif ch == "'":
            in_q = True
            cur.append(ch)
        elif ch == "(":
            depth += 1
            cur.append(ch)
        elif ch == ")":
            if depth == 0:
                fields.append("".join(cur).strip())
                break
            depth -= 1
            cur.append(ch)
        elif ch == "," and depth == 0:
            fields.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
        i += 1
    return fields


def draft_dargs_literal(body):
    """DO 본문의 jsa_draft_only_state VALUES 행에서 dargs 필드의 문자열 리터럴 값을 그대로 꺼낸다.

    두 행 배치를 모두 지원한다(값 순서가 다름):
      · preflight/rollback: ('jsa_draft_only_state'::text, <sigtypes>, <dargs>, <argnames>, …) → dargs = anchor 뒤 1번째
      · postflight:         (v_draft_fn, 'jsa_draft_only_state'::text, <dargs>, <retname>, …)     → dargs = anchor 뒤 0번째
    """
    anchor = "'jsa_draft_only_state'::text,"
    if anchor not in body:
        return None
    pos = body.index(anchor)
    before = body[body.rfind("(", 0, pos) + 1:pos].strip()
    fields = _tuple_fields_after(body, anchor)
    idx = 0 if before else 1
    if len(fields) <= idx:
        return None
    m = re.fullmatch(r"'((?:[^']|'')*)'::text", fields[idx])
    return m.group(1).replace("''", "'") if m else None


R6_DARGS = {
    "후보 preflight": draft_dargs_literal(cand_do),
    "후보 postflight": draft_dargs_literal(cand_post_do),
    "롤백 preflight": draft_dargs_literal(roll_do),
}
R6_FROM_DEF = (", ".join(f"{p.name} {names_of(p.argType.names)[-1]}" for p in (draft_fn.parameters or []))
               if draft_fn is not None else None)
R6_WANT = "p_status text, p_workflow jsonb"
check("R6 회귀: jsa_draft_only_state 기대 인자 문자열이 후보 preflight·후보 postflight·롤백 preflight 3곳 모두 바이트 단위로 'p_status text, p_workflow jsonb' 와 일치(함수 정의의 인자명·타입에서 유도한 값과도 일치)",
      R6_FROM_DEF == R6_WANT
      and len(R6_DARGS) == 3
      and all(v == R6_WANT for v in R6_DARGS.values())
      and len(set(R6_DARGS.values())) == 1,
      " / ".join(f"{k}={v!r}" for k, v in R6_DARGS.items()) + f" / 함수정의={R6_FROM_DEF!r}")


# ══════════════════════════════════════════════════════════════ 7. 결정 매트릭스(정적 유도)
section("7. 기준선 vs 후보 결정 매트릭스 — AST 에서 읽은 상수로 정적으로 유도(실행 아님)")
APPROVED_ROLES = {"member", "admin", "super_admin"}


def is_confirmed(profile_role):
    return profile_role in APPROVED_ROLES


ALLOWED_TOP_KEYS = set(benign_keys)
ALLOWED_COMPLIANCE_KEYS = set(compliance_keys)


def compliance_ok(c):
    """jsa_draft_only_state 중첩 CASE 의 compliance 분기와 같은 판정(정적 모델).
    ① JSON 객체 ② 키는 PR #89 RA_META_KEYS 10개뿐 ③ 값은 모두 JSON 문자열(파이썬 str)일 때만 True."""
    if not isinstance(c, dict):
        return False
    if not set(c.keys()) <= ALLOWED_COMPLIANCE_KEYS:
        return False
    return all(isinstance(v, str) for v in c.values())


def draft_only_state(status, wf):
    """후보 함수 jsa_draft_only_state 본문과 같은 판정을 파이썬으로 옮긴 것.
    wf: dict = JSON 객체, list/str/None = 객체 아님."""
    if status != "draft":
        return False
    if not isinstance(wf, dict):
        return False
    if (set(wf.keys()) - ALLOWED_TOP_KEYS) != set():
        return False
    if "compliance" not in wf:
        return True
    return compliance_ok(wf["compliance"])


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


# ---- R5: 6역할 × 기존/신규(PR #89 workflow.compliance) payload 매트릭스 ----------------------
print("\n  [R5 6역할 × 기존/신규 payload 매트릭스 — 정적 유도(실행 아님)]")
FULL_COMPLIANCE = {
    "raType": "정기", "raDate": "2027-01-05", "raOwner": "안전관리자",
    "raParticipants": "생산2팀 홍길동(조작)\n정비팀 김철수(정비)", "raRep": "근로자대표 박대표",
    "raJoinMethod": "사업장 순회 점검", "raSharePlan": "2026-12-30 09:00 설명회",
    "raShareResult": "2027-01-08 10:00 안전보건교육", "raShareTarget": "전 근로자",
    "raImproveDone": "2027-02-01",
}
check("R5 FULL_COMPLIANCE 키 집합 = AST 에서 읽은 compliance 허용 키 10개와 정확히 일치(PR #89 RA_META_KEYS)",
      set(FULL_COMPLIANCE) == ALLOWED_COMPLIANCE_KEYS and len(FULL_COMPLIANCE) == 10
      and all(isinstance(v, str) for v in FULL_COMPLIANCE.values()))
R5_PAYLOADS = [
    ("E1", "draft", {}, True, "기존", "기본 초안 draft+{}"),
    ("E2", "draft", {"save": {"key": "k"}}, True, "기존", "자동저장 draft+{save}"),
    ("E3", "draft", {"analysis": {"v": 1, "basis": "text"}, "save": {"key": "k"}}, True, "기존", "초안 draft+{analysis,save}"),
    ("E4", "draft", {"author": "A", "history": [{}]}, False, "기존", "draft+표시 워크플로 키"),
    ("E5", "reviewed", {"author": "A", "reviewed": {"by": "A"}, "history": [{}]}, False, "기존", "reviewed"),
    ("E6", "approved", {"author": "A", "approved": {"by": "A"}, "history": [{}]}, False, "기존", "approved"),
    ("E7", "draft", {"memo": "x"}, False, "기존", "draft+모르는 최상위 키"),
    ("E8", "draft", ["draft"], False, "기존", "workflow 비객체(배열)"),
    ("C1", "draft", {"compliance": dict(FULL_COMPLIANCE)}, True, "신규", "PR #89 법정기록 10키(전부 문자열)"),
    ("C2", "draft", {"analysis": {"v": 1}, "save": {"key": "k"}, "compliance": dict(FULL_COMPLIANCE)}, True, "신규", "compliance + analysis·save 공존"),
    ("C3", "draft", {"compliance": {"raType": "정기", "raDate": "2027-01-05"}}, True, "신규", "PR #89 부분 키(문자열)"),
    ("C4", "draft", {"compliance": {}}, True, "신규", "빈 compliance 객체(구조상 안전)"),
    ("C5", "draft", {"compliance": {"raType": "정기", "approved": {"by": "A"}}}, False, "신규", "compliance 안 approved"),
    ("C6", "draft", {"compliance": {"history": []}}, False, "신규", "compliance 안 history"),
    ("C7", "draft", {"compliance": {"status": "approved"}}, False, "신규", "compliance 안 status"),
    ("C8", "draft", {"compliance": {"role": "admin"}}, False, "신규", "compliance 안 role"),
    ("C9", "draft", {"compliance": {"reviewer": "A"}}, False, "신규", "compliance 안 reviewer"),
    ("C10", "draft", {"compliance": {"rejected": {"by": "A"}}}, False, "신규", "compliance 안 rejected"),
    ("C11", "draft", {"compliance": {"raType": 123}}, False, "신규", "값 number(비문자열)"),
    ("C12", "draft", {"compliance": {"raType": {"x": 1}}}, False, "신규", "값 object(비문자열)"),
    ("C13", "draft", {"compliance": ["raType"]}, False, "신규", "compliance 배열(비객체)"),
    ("C14", "draft", {"compliance": "정기"}, False, "신규", "compliance 문자열(비객체)"),
    ("C15", "draft", {"compliance": None}, False, "신규", "compliance null(비객체)"),
    ("C16", "draft", {"compliance": dict(FULL_COMPLIANCE), "approved": {"by": "A"}}, False, "신규", "compliance 밖 최상위 approved"),
    ("C17", "draft", {"compliance": dict(FULL_COMPLIANCE), "history": [{}]}, False, "신규", "compliance 밖 최상위 history"),
    ("C18", "draft", {"compliance": dict(FULL_COMPLIANCE), "memo": "x"}, False, "신규", "compliance 밖 모르는 최상위 키"),
    ("C19", "reviewed", {"compliance": dict(FULL_COMPLIANCE)}, False, "신규", "status reviewed + compliance"),
]
old_n = sum(1 for x in R5_PAYLOADS if x[4] == "기존")
new_n = sum(1 for x in R5_PAYLOADS if x[4] == "신규")
check("R5 payload 27건 = 기존 8 + 신규(PR #89 compliance) 19", len(R5_PAYLOADS) == 27 and old_n == 8 and new_n == 19,
      f"기존 {old_n} · 신규 {new_n}")
check("R5 payload safe 기대값 = jsa_draft_only_state 모델 판정과 전부 일치(허용 키·비허용 키·비문자열·비객체·보호 상태)",
      all(draft_only_state(st, wf) == safe for _, st, wf, safe, _, _ in R5_PAYLOADS),
      ", ".join(pid for pid, st, wf, safe, _, _ in R5_PAYLOADS if draft_only_state(st, wf) != safe))

R5_ROLES = [("member", True), ("admin", True), ("super_admin", True),
            ("pending", False), ("suspended", False), ("NO_PROFILE", False)]
r5_cells = {}
for rname, conf in R5_ROLES:
    for pid, st, wf, safe, cat, desc in R5_PAYLOADS:
        ins_ok = is_confirmed(rname) or draft_only_state(st, wf)
        # UPDATE: OLD 는 기본 초안 draft+{} (소유자 본인 행)
        upd_ok = is_confirmed(rname) or (draft_only_state("draft", {}) and draft_only_state(st, wf))
        r5_cells[(rname, pid)] = (ins_ok, upd_ok)
conf_roles = [r for r, c in R5_ROLES if c]
unconf_roles = [r for r, c in R5_ROLES if not c]
safe_ids = {pid for pid, _, _, safe, _, _ in R5_PAYLOADS if safe}
unsafe_ids = {pid for pid, _, _, safe, _, _ in R5_PAYLOADS if not safe}
check("R5 6역할 × 27 payload = 162셀 × INSERT/UPDATE 324판정 — 승인 역할 162판정 전부 허용(기능 저하 0)",
      len(r5_cells) == 162 and all(r5_cells[(r, p)] == (True, True)
                                   for r in conf_roles for p, *_ in R5_PAYLOADS))
check("R5 미확인 역할 3종 × 27 payload: 기존 초안(E1~E3) + 정상 compliance(C1~C4) 7종만 허용(21셀×2=42), 나머지 20종 60셀×2=120 거부",
      all(r5_cells[(r, p)] == ((p in safe_ids), (p in safe_ids)) for r in unconf_roles for p in safe_ids | unsafe_ids)
      and sum(1 for r in unconf_roles for p in safe_ids if r5_cells[(r, p)] == (True, True)) == 21
      and sum(1 for r in unconf_roles for p in unsafe_ids if r5_cells[(r, p)] == (False, False)) == 60)
check("R5 신규 PR #89 정상 법정기록 저장(C1·C2·C3·C4)은 pending·suspended·프로필없음 모두 INSERT·UPDATE 허용 — RA-COMPLIANCE-RLS-01 해소",
      all(r5_cells[(r, p)] == (True, True) for r in unconf_roles for p in ("C1", "C2", "C3", "C4")))
check("R5 compliance 안 승인·반려·결재·이력·상태·역할·검토자 키(C5~C10)와 비문자열(C11·C12)·비객체(C13~C15)·최상위 승인 키(C16~C19)는 미확인 역할 전부 거부",
      all(r5_cells[(r, p)] == (False, False) for r in unconf_roles
          for p in ("C5", "C6", "C7", "C8", "C9", "C10", "C11", "C12", "C13", "C14", "C15", "C16", "C17", "C18", "C19")))
check("R5 승인 역할 3종은 C1~C19 포함 전 payload 허용(승인 역할은 상태·워크플로 무제한 — 기준선과 동일)",
      all(r5_cells[(r, p)] == (True, True) for r in conf_roles for p, *_ in R5_PAYLOADS))

R5_OLD_PROTECTED = [
    ("S3", "draft", {"author": "A", "history": [{}]}, "보호 draft+표시 워크플로"),
    ("S4", "reviewed", {"author": "A", "reviewed": {"by": "A"}, "history": [{}]}, "보호 reviewed"),
    ("S5", "approved", {"author": "A", "approved": {"by": "A"}, "history": [{}]}, "보호 approved"),
]
R5_NEW_COMPLIANCE = [
    ("C1", "draft", {"compliance": dict(FULL_COMPLIANCE)}),
    ("C2", "draft", {"analysis": {"v": 1}, "save": {"key": "k"}, "compliance": dict(FULL_COMPLIANCE)}),
]
r5_prot = {}
for rname, conf in R5_ROLES:
    for oid_, ost, owf, _ in R5_OLD_PROTECTED:
        for nid_, nst, nwf in R5_NEW_COMPLIANCE:
            # UPDATE USING(OLD) AND WITH CHECK(NEW)
            r5_prot[(rname, oid_, nid_)] = is_confirmed(rname) or (draft_only_state(ost, owf) and draft_only_state(nst, nwf))
check("R5 보호 OLD 행을 compliance-only 초안으로 덮는 공격 차단 100% 보존: 6역할 × 보호 OLD 3 × NEW 2 = 36셀 — 승인 18 허용·미확인 18 거부(USING 0행)",
      len(r5_prot) == 36
      and sum(1 for k, v in r5_prot.items() if k[0] in conf_roles and v) == 18
      and sum(1 for k, v in r5_prot.items() if k[0] in unconf_roles and not v) == 18)
check("R5 미확인 역할: compliance 초안 수정(OLD draft+{compliance} → NEW C1/C2) 허용 — 법정 기록 수정 기능 저하 0",
      all(draft_only_state("draft", {"compliance": dict(FULL_COMPLIANCE)}) and draft_only_state(nst, nwf)
          for _ in unconf_roles for _, nst, nwf in R5_NEW_COMPLIANCE))
check("R5 미확인 역할: compliance 초안에 승인 키를 더하면(WITH CHECK) 거부 · compliance 안 history/승인 키도 거부",
      all(not draft_only_state("draft", {"compliance": dict(FULL_COMPLIANCE), "approved": {"by": "A"}})
          and not draft_only_state("draft", {"compliance": dict(FULL_COMPLIANCE), "history": [{}]})
          and not draft_only_state("draft", {"compliance": {"approved": "A"}})
          and not draft_only_state("draft", {"compliance": {"history": []}})
          for _ in unconf_roles))

for rname, conf in R5_ROLES:
    ok_ins = sum(1 for p, *_ in R5_PAYLOADS if r5_cells[(rname, p)][0])
    ok_upd = sum(1 for p, *_ in R5_PAYLOADS if r5_cells[(rname, p)][1])
    print(f"    {rname:<10} INSERT 허용 {ok_ins:>2}/27 · UPDATE(OLD draft+{{}}) 허용 {ok_upd:>2}/27")
print("    신규 compliance 정상(C1~C4): 승인 역할=허용, pending/suspended/프로필없음=허용(초안 법정기록 저장)")
print("    compliance 안팎 승인/이력 키·비문자열·비객체(C5~C19): 승인 역할 외 전부 거부(42501 또는 USING 0행)")
print("    보호 OLD(S3~S5) → compliance-only 초안: 미확인 역할 18/18 거부(USING 0행) · 승인 역할 18/18 허용")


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
    [U21] (R5 · #8270544494 FAIL 1) clean install + 합성 anon→authenticated 상속 멤버십(GRANT authenticated TO anon) 상태에서 후보 적용 → 사전 preflight 는 v_total=0 으로 조기 반환하지만 DDL 직후 사후 검증 DO 가 has_function_privilege(anon, fn, 'EXECUTE')=true 를 검출해 RAISE EXCEPTION → 트랜잭션 전체 롤백. 확인: 후보 함수 2·정책 2 = 0개 잔존, 기존 정책 4개 그대로, anon 유효 EXECUTE 없음, 변경 0건(트랜잭션 롤백) 메시지
    [U22] (R5 · #8270544494 FAIL 2) clean install + 합성 ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO extra_role 상태에서 후보 적용 → 직접 ACL(aclexplode)에 extra_role EXECUTE·유효 권한 true 검출 → RAISE EXCEPTION·롤백, 후보 객체 0개 잔존. 후보는 ALTER DEFAULT PRIVILEGES·역할·기본 권한을 변경·삭제하지 않았다(원래 설정 그대로 — 사후에도 extra_role 기본 권한 설정 존재)
    [U23] (R5 · #8270613016 RA-COMPLIANCE-RLS-01) 정상 역할·상속·기본 권한 없는 clean install → 사후 검증 통과·commit(함수 2·정책 2 생성) / PR #89 payload: pending·suspended·프로필없음 각각 status=draft, workflow={"compliance":{"raType":"정기","raDate":"2027-01-05","raOwner":…,"raImproveDone":"2027-02-01"}}(RA_META_KEYS 10키 문자열) INSERT 및 기존 draft→compliance UPDATE 허용
    [U24] (R5) 미확인 역할: compliance 안팎에 approved·history·status·role·reviewer·rejected 키(또는 모르는 키)·비문자열 값(number/object)·비객체 compliance(배열/문자열/null)·최상위 승인 키·status=reviewed+compliance → INSERT/UPDATE 42501 거부. 보호 OLD 행(reviewed/approved/draft+표시 워크플로)을 compliance-only 초안으로 덮는 UPDATE → USING 필터 0행
    [U25] (R5) 6역할(member·admin·super_admin·pending·suspended·프로필없음) × 기존/신규 payload 27종(기존 8 + PR #89 compliance 19) INSERT·UPDATE 매트릭스 엔진 실측(정적 모델 162셀×2)

  · 릴리 격리 엔진 참고: #8270102597(R3, PG 17.5) 21/26 PASS·R4 회귀 5건 → R4(#8264643422)에서 보완, #8270544494(R4 실제 엔진 27/29 — R3 26/26 PASS·INVOKER 6역할 PASS, 클린 설치 ACL 실패 2건) → R5(U21·U22)에서 보완, #8270613016(PG 19.0 · PR #89 연동 6건 42501) → R5(U23·U24)에서 보완.
    R5 통합 후보로 전체 U01~U25 재실행을 요청한다. U19 브라우저·U20 실제 프런트 payload 재현은 여전히 NOT RUN 이다."""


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
check("§11.2: 격리 엔진 시험 U01~U25 이 운영 승인·SQL Editor 적용보다 먼저",
      bool(sec112) and "U01~U25" in sec112 and "격리" in sec112
      and "운영 승인" in sec112 and "SQL Editor" in sec112
      and sec112.index("U01~U25") < sec112.index("운영 승인") < sec112.index("SQL Editor"))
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


# ══════════════════════════════════════════════════════════════ 8-R5. R5 문서·검사 정합
section("8-R5. R5 통합 정합 — 사후 ACL·유효 권한 · PR #89 workflow.compliance 계약 · 6역할×기존/신규 payload 매트릭스")
COMPLIANCE_KEYS_10 = ["raType", "raDate", "raOwner", "raParticipants", "raRep",
                      "raJoinMethod", "raSharePlan", "raShareResult", "raShareTarget", "raImproveDone"]
check("문서·후보·롤백에 R5 출처(#8270544494·#8270613016) 기재",
      all(x in docs_text for x in ("#8270544494", "#8270613016", "RA-COMPLIANCE-RLS-01"))
      and all(x in cand_text for x in ("#8270544494", "#8270613016", "RA-COMPLIANCE-RLS-01"))
      and all(x in roll_text for x in ("#8270544494", "#8270613016")))
ok, d = has_terms(docs_text, ["사후 검증", "DDL 실행 직후", "COMMIT 직전", "같은 트랜잭션", "aclexplode", "has_function_privilege",
                               "anon→authenticated", "ALTER DEFAULT PRIVILEGES", "extra_role", "GRANT OPTION",
                               "변경 0건(트랜잭션 롤백)", "후보 객체 0개", "v_total = 0", "조기 반환", "무관한 역할",
                               "바꾸지 않는다", "직접 ACL", "유효 권한", "상속"])
check("문서 §5.9(A): R5 사후 검증 위치·직접 ACL·유효 권한(상속)·역할/기본 권한 무변경·클린 설치 롤백 후보 객체 0개 기재", ok, d)
ok, d = has_terms(docs_text, ["workflow.compliance", "RA_META_KEYS", "PR #89", "39763122", "문자열", "jsonb_each",
                               "비객체", "비문자열", "approved", "history", "status", "role", "reviewer", "rejected",
                               "보호 OLD", "100% 보존", "USING", "WITH CHECK", "0행", "42501"])
check("문서 §5.9(B): PR #89 workflow.compliance 실제 계약(객체·10키·문자열 값)·승인/이력 키 차단·보호 OLD 보존 기재", ok, d)
ok, d = has_terms(docs_text, COMPLIANCE_KEYS_10)
check("문서: PR #89 RA_META_KEYS 10키 정확 명칭 모두 기재", ok, d)
ok, d = has_terms(cand_text, COMPLIANCE_KEYS_10 + ["compliance", "RA_META_KEYS", "jsonb_each", "R5"])
check("후보 SQL 주석·본문: compliance 10키·RA_META_KEYS·jsonb_each·R5 기재", ok, d)
ok, d = has_terms(roll_text, ["compliance"] + COMPLIANCE_KEYS_10)
check("롤백 SQL preflight 기대 본문: R5 compliance 10키 동기화", ok, d)
ok, d = has_terms(docs_text, ["§7.2", "6역할", "기존 8", "신규 PR #89 19", "27 payload", "162셀", "324판정",
                               "36셀", "C1~C4", "C5~C19", "E1~E3", "RA-COMPLIANCE-RLS-01 해소", "보호 OLD 행"])
check("문서 §7.2: 6역할×기존/신규 payload 매트릭스(27종·162셀·324판정)·보호 OLD 36셀·RA-COMPLIANCE-RLS-01 해소 기재", ok, d)
ok, d = has_terms(docs_text, ["U21", "U22", "U23", "U24", "U25", "R5 사후 검증 블록", "연동 회귀"])
check("문서 §10.3: U21~U25(R5 클린 설치 2건·PR #89 compliance·매트릭스) 명세 기재", ok, d)
ok, d = has_terms(U_TEXT, ["U21", "U22", "U23", "U24", "U25", "anon→authenticated", "ALTER DEFAULT PRIVILEGES",
                            "extra_role", "compliance", "RA-COMPLIANCE-RLS-01", "후보 함수 2·정책 2 = 0개", "42501", "0행"])
check("미실행 목록(U_TEXT): U21~U25·anon→authenticated·ALTER DEFAULT PRIVILEGES extra_role·compliance 42501/0행 명세 포함", ok, d)
check("후보·롤백 preflight 기대 본문에 R5 compliance 분기 포함(문서 §5.1 코드 스니펫과 동일 원문)",
      "jsonb_each(p_workflow -> 'compliance') as e(key, value)" in docs_text
      and "jsonb_each(p_workflow -> 'compliance') as e(key, value)" in cand_do
      and "jsonb_each(p_workflow -> 'compliance') as e(key, value)" in roll_do)


# ══════════════════════════════════════════════════════════════ 9. 실행하지 못한 테스트
section("9. 실행하지 못한 테스트 (정직 고지) — 실제 PostgreSQL 엔진 없음")
print(U_TEXT)
unexecuted = 25
print(f"\n  미실행 실행 테스트: {unexecuted}건 (위 U01~U25) — 통과로 세지 않았다.")


# ══════════════════════════════════════════════════════════════ 요약
print("\n" + "=" * 72)
print(f"정적 검증 결과: 통과 {passed} · 실패 {failed} (실행 테스트 미실행 {unexecuted}건은 별도)")
if failures:
    print("실패 목록:")
    for f in failures:
        print("  - " + f)
print("=" * 72)
sys.exit(1 if failed else 0)
