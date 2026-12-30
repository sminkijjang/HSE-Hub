# HSE 법규등록부 및 법규준수평가 (Legal Register & Compliance Evaluation)

2026-12-29 · Draft PR (`pickle/checklist-pro-20261229`) · 0원 무료 · main 병합·운영 배포 안 함

## 1. 무엇인가

`index.html#checklist` 패널(`현장 실무`)을 **「HSE 법규등록부 및 법규준수평가」** 도구로 업그레이드했다.
기존 「PSM·화관법 기본 점검 40항목」 체크리스트는 **하위 탭 2**로 그대로 보존한다.

| 하위 탭 | 내용 |
|---|---|
| 1. 법규등록부·준수평가 (기본) | 연도·반기(H1 상반기 / H2 하반기) 단위 법규등록부·준수평가 |
| 2. PSM·화관법 기본 점검 40항목 | 기존 체크리스트 6세트 40항목 (기능·저장 키 `hsehub.chk.v1` 그대로) |

### 법적 근거 · 대응 표준 (화면 상단 설명 · Excel 요약 시트 · PDF 보고서 헤더에 표기)

- **중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)** — 안전·보건 관계 법령에 따른 의무를 이행했는지 **반기 1회 이상 점검**하고, 이행되지 않은 사실이 확인되면 인력 배치·예산 추가 편성 등 **필요한 조치**를 해야 합니다.
  - 국가법령정보센터 현행 조문(시행 2025.10.1., 대통령령 제35805호)으로 확인했다.
  - 참고: 시행령 **제4조 제8호**는 중대산업재해 대응 매뉴얼의 반기 1회 점검 조항으로, 법규준수평가의 직접 근거 조항은 제5조 제2항 제1호·제2호다. (같은 조 제3호 유해·위험요인 확인·개선 반기 점검, 제9호 도급 기준·절차 반기 점검)
- **ISO 45001 · ISO 14001 법규준수평가 대응** — A4 인쇄 보고서(평가 개요·법령별 준수율·반기 추이·상세·개선조치·서명란).

## 2. 핵심 기능

### 2-1. 법규등록부 (Legal Register)
- **법령 후보**: `data/lawsData.json` 의 국내 법령 30건(법률·시행령·시행규칙)을 그대로 사용한다. **없는 법령을 지어내지 않는다.**
  - 법령별 「핵심의무 N건 등록」 = `checkpoints` 문구를 항목으로 등록.
  - 「조항 보기」 = `articles` 의 조항 번호·제목·의무 내용·대상·주기 확인 후 **개별 조항 등록**.
  - **직접 항목 추가**: 법령 데이터에 없는 사내 기준·고시·자치법규를 직접 입력(법령·규정명, 약칭, 조항, 대상, 주기, 의무 내용).
- **사업장 프로파일 빠른 필터**: 상시근로자 수(1~4 / 5~49 / 50~299 / 300+)와 15개 조건(PSM, 유해화학물질, 위험물, 대기·수질 배출, 폐기물, 고압가스, 도시가스·LPG, 전기, 보일러, 건설공사, 연구실, 온실가스, 지중저장, 소방)을 고르면 `lawsData.json` 의 해당 법령 후보를 사유와 함께 추천한다. 「추천 법령 핵심의무 전체 등록」 가능.
- 같은 법령·조항을 다시 등록하면 중복 없이 건너뛴다.

### 2-2. 법규준수평가 (Compliance Evaluation)
- 항목마다:
  - **적용 여부**: 해당 / 비해당 (비해당이면 판정은 자동 미평가·판정 버튼 잠금)
  - **준수 판정**: 준수 / 일부미흡(관찰) / 미준수 / 미평가 (판정 시 평가일 자동 입력, 오늘 날짜)
  - **평가일 · 담당자/부서 · 증빙자료/근거 · 개선조치 계획 · 완료기한**
- 대시보드: **총 등록 법규 · 해당 법규 · 준수율(%) · 미준수/일부미흡 건수**.
  - 준수율 = 준수 ÷ 평가 완료(준수+일부미흡+미준수) × 100. **분모는 평가 완료 항목만**이며 비해당·미평가(미확인)는 분모에서 제외한다.
  - 화면·Excel·PDF 모두 **분모와 평가 범위(평가 완료 N/해당 M건, coverage %)** 를 함께 표시하고 “잠정치이며 법적 인증이 아니다”를 명시한다(`RATE_DENOM_NOTE`). 평가 전 항목이 있으면 미평가 N건 제외를 표기한다.
  - 상태 칩(준수·일부미흡·미준수·미평가·비해당)과 **법령별 준수율 막대**.
- 필터: **법령별 선택 · 전체/미준수·일부미흡/미평가/비해당 · 검색**(법령·의무·담당자·증빙·개선조치).

### 2-3. 연도 · 반기(H1/H2) 관리
- 상단에서 **연도**(회원: 현재 연도 −3 ~ +2, 기존 자료 연도)와 **반기**(상반기 H1 / 하반기 H2)를 골라 기간별로 따로 저장·평가한다.
- **직전 반기 등록 항목 복사해 새 반기 시작**: 직전 반기(H2→같은 해 H1, H1→전년도 H2)에 등록 항목이 있고 현재 반기가 비어 있을 때 복사. 판정·평가일·증빙·개선조치·완료기한은 비우고(미평가), 담당자·적용 여부·항목·기본정보는 유지한다.
- **반기 추이 비교**: 기간별 전체 준수율·전기 대비(pp)·법령별 준수율 요약.
- 요약은 Excel 「준수평가 요약」 시트, PDF 「3. 반기 추이 비교」 표에도 들어간다.

### 2-4. 보고서 출력
| 형식 | 내용 |
|---|---|
| **Excel(.xlsx)** | 「준수평가 요약」 (기본정보·법적 근거·ISO·KPI·평가 범위·준수율 분모 안내·법령별 준수율·반기 추이) + 「법규등록부·준수평가 상세」 (14열) + 「개선조치(미준수) 목록」. 기존 `js/kma-xlsx.js` (경량 무의존성 OOXML) 재사용. |
| **CSV** | UTF-8 BOM · 상세 14열 · 쉼표/따옴표/줄바꿈 이스케이프 |
| **PDF(인쇄)** | A4 세로 `@media print`. `#lrPrintRoot` 만 표시(나머지 화면 숨김). 평가 개요·요약(준수율 라벨에 평가 완료/해당 병기 + 평가 범위·분모 안내 문단)·법령별 준수율·반기 추이·상세·개선조치·서명란(작성/검토/승인)·법적 근거·면책. Ctrl+P(`beforeprint`)도 지원. |
| JSON 백업/불러오기 | `{schema:'hse-legal-register-v1', period:{...}}` |

## 3. 권한 — 비회원 예시 vs 정회원 저장

| 구분 | 화면 | 편집·저장·내보내기 |
|---|---|---|
| **비회원(일반)** | **「법규등록부·준수평가 예시」** 배지 + 대표 샘플(2026 H1·H2, 16항목: 산안법·중처법·화관법·화평법·위험물·대기·폐기물·안전보건규칙·소방) **읽기 전용 체험 뷰**. 반기 전환·필터·검색·법규 후보 탐색은 가능. | 모두 **잠금**(입력칸·버튼 disabled, 강제 클릭도 `guardEdit()` 안내). 상단에 「정회원 로그인 후 연도·반기별로 사용」 안내 + [정회원 로그인] 버튼(`HSEAuth.open('login')`). |
| **정회원(로그인)** | 실제 사업장 법규등록부 | 편집 · 연도/반기별 저장 · Excel/CSV/PDF/JSON |

### 저장 연동 (기존 Supabase 구조와 같은 패턴)

- 인증: `js/auth.js` 의 `window.HSEAuth` (`authState()` · `isMember()` · `session()` · `client()`), 이벤트 `hse:auth-state` · `hse:role` · `hse:account-changed` · `hse:account-reset` 구독. 확인 전(auth_pending)은 「회원 상태를 확인하는 중…」, 실패·비회원은 예시 뷰(fail-closed).
- 저장소: 기존 `jsa_eval_profiles` 와 같은 **프런트 Supabase 클라이언트 직접 + RLS(본인 행만)** 방식.
  - 새 테이블 **`hse_legal_registers`** — 한 사람 × 한 기간(연도, H1/H2) = 한 행. `js/legal-register.js` 는
    `from('hse_legal_registers').select(...)` (불러오기) / `.upsert({user_id, period_year, period_half, data}, {onConflict:'user_id,period_year,period_half'})` (저장).
  - **운영 반영 전 Supabase SQL 실행 필요**: `supabase/hse_legal_registers.sql`.
  - 표가 아직 없거나(PGRST205 등) 저장이 실패하면 **이 기기의 계정 전용 보관함**(`localStorage hsehub.legalreg.local.u.<uid>.v1`)에 저장하고 상태 문구로 안내한다(`계정 DB 표 없음 — 이 기기 보관함에 저장됨`). **운영 DB는 임의로 변경하지 않는다.**
- 자동 저장·기간/계정 경합 방지(2026-12-29 릴리 리뷰 보완):
  - 편집할 때마다 **편집 시점의 계정 uid · 기간 키 · 스냅샷(deep copy) · epoch** 를 붙잡은 저장 대기 레코드(`S.pending[uid|key]`)를 만든다. 0.9초 디바운스 타이머는 이 레코드만 소비하며 실행 시점의 현재 기간(`cur()`)을 저장하지 않는다.
  - **반기 전환(`switchPeriod`)**: 바꾸기 전에 대기 레코드를 즉시 flush한다. 레코드가 자기 기간 키·스냅샷을 들고 있어 빠른 편집 후 전환해도 원래 기간으로 저장되고 다른 기간이 섞이지 않는다.
  - **계정/epoch 변경(`applyAuth`)**: 초기화 전에 이전 계정의 대기 편집을 그 계정의 기기 보관함(localStorage)에 `unsynced` 로 확정 보존한다. DB 응답을 `await` 한 뒤에는 uid 뿐 아니라 **epoch(세션)** 까지 다시 확인해, 기다리는 사이 계정이 바뀌었으면 응답을 현재 계정 화면에 반영하지 않고 이전 계정 보관함에 미동기화로 남긴다.
  - **계정 DB 불러오기**: `mergeRemotePeriods()` 로 로컬/원격을 병합한다. 이 기기의 미동기화 편집(`unsynced`)이거나 로컬 `updatedAt` 이 원격보다 최신이면 원격으로 덮어쓰지 않고 보존한 뒤 계정 DB로 다시 올린다(원격에 없는 로컬 기간도 보존·재전송). 삭제되었거나 동일 시각·원격 최신이면 원격을 따른다.
  - **localStorage 실패 처리**: `saveLocalPeriod()` 가 `lsSet` 반환값을 그대로 돌려주고, 실패하면 화면은 “저장 실패 — 계정 DB에도 이 기기 보관함에도 저장하지 못했습니다”를 표시하며(저장됨이라고 속이지 않음) dirty 와 실패 레코드를 유지한다. 수동 저장 시 토스트로도 안내한다.
  - **계정 전환 보존 실패(2026-12-29 R3 보완)**: `preservePendingForSwitch()` 는 `saveLocalPeriod()` 가 성공(`true`)한 항목만 `S.pending` 에서 지우고, 실패한 항목은 대기 목록에 남겨 재시도 기회를 유지하며 `lastSaveFailed` 를 유지한다(계정 전환 뒤 상태 초기화에도 지우지 않음 — 무음 유실 차단).
  - **동시 편집 버전(`seq`, R3 보완)**: 저장 대기 레코드마다 단조 증가 `seq` 를 붙인다. `flushPending` 이 DB 응답을 `await` 하는 동안 같은 기간에 더 새로운 편집(높은 `seq`)이 들어오면, 이전 레코드 저장이 실패하거나 기기 보관함으로 fallback 되어도 이전 스냅샷으로 최신 레코드·보관본을 덮지 않는다(최신 레코드를 보존하고 이어서 저장 시도). 기기 보관함 `meta.seq` 도 더 낮은 `unsynced` 저장을 거부해 세션을 건너도 최신 편집을 지킨다. 이전 계정 레코드가 기기 보관함에도 못 남으면 유실 없이 대기 목록에 되돌린다(자동 반복 없음).
  - **저장 실패 내구성 구분(R4 보완)**: 저장 대기 레코드마다 소유자 `uid`·`epoch` 와 함께 `failed`·`memoryOnly`(어디에도 내구 저장되지 않아 메모리에만 남음)를 둔다. A 계정에서 localStorage 저장이 실패해 전환·보존에 실패한 레코드는 `memoryOnly` 로 표시되고, 다른 계정 B 가 로그인해 저장에 성공해도 그 레코드의 실패 상태는 지워지지 않는다(공유 `lastSaveFailed` 유지, `memoryOnlyPending` 카운트). 실패·경고는 레코드 단위로만 해제되며, B 화면에는 A 레코드의 내용·소유자를 표시하지 않고 “저장하지 못한 편집 N건이 이 기기에만 남아 있습니다 — 새로고침·탭을 닫으면 사라집니다” 일반 경고만 보여 준다. 페이지 이탈 시 `beforeunload` 경고, `pagehide` 때 각 소유자 기기 보관함에 재저장을 한 번 더 시도한다(무음 유실 방지).
  - **재로그인 epoch 재바인딩(R4 보완)**: 같은 계정이 새 epoch(재로그인)로 돌아오면 `loadMemberData()` 가 남아 있던 이전 epoch 대기 레코드를 현재 epoch 로 다시 묶고 최신 스냅샷으로 재대기시킨다. `flush` 가 자기 레코드를 stale 로 오판해 DB 저장 없이 지우던 문제를 막고, “계정 DB로 다시 저장합니다” 안내 뒤 실제 `upsert` 가 일어난다. 같은 계정·같은 epoch 레코드는 그대로 두고 다른 계정 레코드는 건드리지 않는다.
  - **재바인딩 내구성 상태 유지(R5 보완, R7 스냅샷 단위로 한정)**: `queuePending()` 은 같은 계정(`uid`)·기간의 기존 대기 레코드와 **정확한 스냅샷 내용(`snapshotSig` — `updatedAt` 제외)이 같을 때만** `memoryOnly`·`failed`·`durable` 상태를 새 레코드가 이어받는다(다른 계정 레코드·내용이 바뀐 새 스냅샷에서는 절대 이어받지 않는다). 재로그인(새 epoch) 재바인딩 직후 900ms 저장 대기 중에도 `memoryOnlyPending`·`lastSaveFailed` 가 유지되어 `beforeunload` 이탈 경고(`preventDefault`)와 `pagehide` 재저장 시도가 동작한다.
  - **대기 수 집계·경고 우선순위(R5 보완, P2 R7 보완)**: `refreshDirtyFlag()` 는 `summarizePending()` 으로 전체 대기 레코드를 끝까지 순회해 `memoryOnlyPending` 을 센다(앞 레코드에서 단축 평가로 멈추지 않아 레코드 순서와 무관하게 정확). `renderSaveState()` 는 `memoryOnlyPending > 0` 경고를 `저장 중…`·`lastSaveFailed` 일반 오류보다 먼저 표시해, 실제 메모리에만 남은 데이터가 있으면 저장 중이어도 탭 닫기 전 조치 안내가 가려지지 않게 한다(비차단 경고).
  - **전송 중(in-flight) 내구성 보호(R6 보완)**: `flushPending()` 은 `await commitPending()` 전에 `S.pending[pk]` 를 지우지 않고, 소유자·epoch·seq 가 묶인 레코드를 응답이 올 때까지 `S.pending` 에 고정한다(같은 객체를 `S.inflight[pk]` 로 표시). 따라서 전송 중에도 `memoryOnlyPending` 집계·`beforeunload` 이탈 경고(`preventDefault`)·`pagehide` 기기 보관함 재저장 시도가 그대로 동작하고, 같은 레코드는 `S.inflight` 로 제외해 중복 전송하지 않는다. 응답 뒤에는 슬롯이 이번 rec 일 때만 대기 해제하고, 같은 기간에 더 새로운(높은 `seq`) 레코드가 있으면 그 레코드를 보존해 이어서 저장한다(실패 복원·stale 복원 모두 같은 `seq` 비교). `pagehide` 재저장이 성공하면 in-flight 레코드는 대기 목록에 고정한 채 `memoryOnly` 만 해제하고 `durable=true` 로 표시하며, 계정이 바뀌어도 레코드는 원래 소유자 키에 남아 다른 계정 화면·보관함에 내용이 새지 않는다.
  - **스냅샷 단위 내구성(R7 보완)**: `durable`·`memoryOnly` 는 키가 아니라 **정확한 스냅샷 내용에 속한다**. 전송 중인 옛 스냅샷이 `pagehide` 로 기기 보관함에 저장돼 `durable=true` 가 된 상태에서 사용자가 같은 기간을 새 내용(`seq2`)으로 수정하면, `queuePending()` 은 내용이 다르므로 `durable`·`memoryOnly`·`failed` 를 물려주지 않고 새 레코드를 `durable=false` 로 시작한다(옛 레코드에는 `supersededBy=rec.seq`). 이탈 보호는 `durable !== true` 인 대기 스냅샷 전체를 대상으로 하므로 새 스냅샷은 저장 확인 전까지 `beforeunload` 경고·`pagehide` 저장 시도로 보호된다(`pagehide` 저장소 실패 시 `memoryOnly=true`·`failed=true` 로 표시, 거짓 `durable=true` 없음). `commitPending`·`flushPending` 은 `superseded` 된 옛 레코드가 실패 응답 뒤 되살아나 최신 스냅샷을 덮지 않게 하며, `saveLocalPeriod` 의 `meta.seq` 가드는 동기화 저장(`synced:true`)에도 적용되어 더 새로운 미동기화 보관본을 덮지 않는다.
  - **로컬 보관 상태 vs 계정 DB 동기화 완료 구분(R8 보완)**: `pagehide` 로 기기 보관함에만 저장(`synced:false`, `meta.unsynced=true`)된 스냅샷이 대기 목록에서 빠져 `pending=0·dirty=false` 가 되더라도, `renderSaveState()` 는 현재 계정의 기기 보관함 `meta.unsynced` 를 `localUnsyncedSummary()` 로 먼저 확인해 이전 계정 DB 저장 시각을 “계정 DB에 저장됨”으로 잘못 표시하지 않는다. 대신 “이 기기 보관함에 저장됨 — 계정 DB 미동기화 · 시각” 경고(`is-warn`)를 보여 주고, `pagehide` 보관 직후 라벨도 바로 갱신한다.
  - **BFCache 복귀 재큐(R8 보완)**: `pageshow`(같은 문서로 되돌아온 복귀 포함)에서 `resumeUnsyncedPending()` 이 현재 계정(`uid`·현재 `epoch`)의 기기 보관함 미동기화 스냅샷을 다시 저장 대기(`queuePending(uid, p, k, S.epoch)`)로 올려 계정 DB 동기화를 재개한다(`rec.durable=true` — 로컬 내구성은 확인, DB 동기화는 대기). 이미 대기·전송 중(`S.inflight`)인 레코드나 더 새로운 편집(높은 `seq`)은 보관본으로 덮지 않고, 내용이 정확히 같은 스냅샷이면 재큐·중복 전송 없이 `durable`·`memoryOnly`·`failed` 메타데이터만 복구한다. 전체 새로고침(새 문서)은 기존처럼 `loadMemberData()` 의 `mergeRemotePeriods()`·재대기 경로가 로컬 보관본을 복원해 계정 DB로 다시 저장한다.
- 저장 데이터에는 사용자가 입력한 자기평가 내용만 담는다(법령 후보는 `lawsData.json` 에서 매번 읽음). 사업장명·담당자·부서·증빙에는 개인정보·회사 기밀 입력 금지 안내(화면 기본정보 섹션·SQL 주석).

### SQL 마이그레이션 — `supabase/hse_legal_registers.sql`
- `period_year smallint check (2000~2100)`, `period_half text check ('H1','H2')`, `data jsonb`
- unique `(user_id, period_year, period_half)`, `updated_at` 트리거(`jsa_touch_updated_at` 재사용)
- **서버 인가(정회원 역할 검증)**: `public.hse_can_use_legal_registers()` — `SECURITY DEFINER` + `search_path` 고정으로 `public.member_profiles.role in ('member','admin','super_admin')` 인 경우에만 true(pending/suspended/행 없음은 거부). `public·anon` 실행 회수, `authenticated` 만 실행. 전제: `supabase/member_roles.sql` 적용.
- RLS select/insert/update/delete 모두 `user_id = auth.uid() and public.hse_can_use_legal_registers()`. 관리자도 다른 회원 행은 읽지 못한다(본인 행만). `grant ... to authenticated`, `revoke all from anon`.
- 주석에 **화면 권한 잠금은 UX 일 뿐 인가 경계는 서버(RLS+역할 함수)** 임을 명시. `data` 의 사업장명·담당자·부서·증빙·개선조치는 민감할 수 있으므로 데이터 최소화 안내(식별번호·연락처·계약 내용 금지, 증빙은 문서명·보관 위치 권장).
- ⚠️ **운영 DB 미적용** — 이 파일은 아직 운영 Supabase 에 실행하지 않았다.

## 4. 파일

| 파일 | 내용 |
|---|---|
| `js/legal-register.js` (신규) | 순수 함수(카탈로그·추천·집계·필터·추이·복사·CSV·XLSX 시트·인쇄 HTML·예시·JSON 검증) + 브라우저 UI·인증·저장·내보내기 (`window.HLR`, Node `module.exports`) |
| `css/legal-register.css` (신규) | 패널 하위 탭 `.cl-subtab`, 카드·목록·대시보드·모바일·A4 인쇄(`@media print`) |
| `index.html` | `#panel-checklist` 하위 탭 2개로 재구성(기존 체크리스트 요소 보존), CSS/JS 연결, `go('checklist')` 에서 `HLR.boot()`, 상단 메뉴 라벨 3곳 + 도구 칩 라벨 갱신 |
| `supabase/hse_legal_registers.sql` (신규) | 계정 저장 테이블 DDL·RLS (운영 미적용) |
| `tests/legal-register.test.mjs` (신규) | 단위 218개 |
| `tests/legal-register.browser.mjs` (신규) | 실제 브라우저 235개 (데스크톱 1440 · 모바일 390 · 저장 회귀 시나리오) |
| `deliverables/legal-register/` | 스크린샷(guest/member/모바일), `sample-export.xlsx` · `.csv` · `sample-backup.json` · `sample-report-a4.pdf` |

## 5. 검증 결과

```
node tests/legal-register.test.mjs        # 218/218 통과
node tests/legal-register.browser.mjs     # 235/235 통과
```

- 단위: 법적 근거/ISO 문구, 카탈로그=lawsData 1:1, 프로파일 추천(조건별·없는 법령 0), 핵심의무·조항·직접 항목 등록/중복/삭제, 적용·판정·집계(준수율 분모·평가 범위 coverage), 필터·검색, 연도·반기 키·직전 반기 복사·추이, 예시 데이터, CSV BOM/이스케이프, XLSX 3시트 구조(평가 범위·준수율 분모 안내 포함), 인쇄 HTML(XSS 이스케이프 포함·평가 범위 문단), JSON 왕복·정규화, SQL 정적 검사(역할 함수·정책·주석), index 연결·개인정보/회사명 0, **회귀 74건**: `mergeRemotePeriods` 로컬 미동기화 편집 보존 6, coverage·분모 표기 9, SQL 역할·인가 경계 주석 6, 저장 스냅샷·기간/계정 격리·localStorage 실패 정적 검사 12, R3(보존 실패 유지·seq 덮어쓰기 방지·기기 보관함 seq 가드) 정적 검사 7, R4(실패 내구성 `memoryOnly`·레코드 단위 해제·일반 경고·epoch 재바인딩·이탈 보호) 정적 검사 9, R5(`summarizePending` two-order 6·재바인딩 상태 이어받기·전체 순회 카운트·경고 우선순위·이탈 보호) 14, R6(in-flight pending 고정·중복 전송 방지·seq 비교·pagehide 내구화·비확산) 11, R7(스냅샷 단위 durable·내용 변경 시 비상속·superseded·P2 경고 우선) 9, R8(로컬 미동기화 vs DB 동기화 라벨 구분·pageshow 재큐·중복/덮어쓰기 금지·pagehide 라벨 갱신) 9.
- 브라우저: 비회원 예시 배지·읽기 전용 잠금(80개 입력칸·버튼 disabled + 강제 클릭 차단), 기존 40항목 체크리스트 동작 보존, 정회원 로그인(`HSEAuth.testSession` + 합성 Supabase REST 가로채기) → 프로파일 추천 → 등록 → 판정·메모 → 필터 → 연도/반기 전환 → 직전 반기 복사 → 저장(upsert) → 새로고침 후 불러오기 → Excel(openpyxl 검증)·CSV·JSON·PDF(A4) → 계정 DB 없음 fallback, 모바일 390 가로 넘침 0, JS 오류 0. **회귀(섹션 6) 76건**: 6a 빠른 편집 직후 반기 전환(타이머 오저장·유실 방지), 6b 원격 로드의 로컬 미동기화 편집 보존·재전송, 6c localStorage 실패 안내·dirty 유지, 6d 계정 전환 중 편집 보존·재로그인 복원, 6e 지연 저장 응답의 epoch 폐기, 6f 계정 전환 중 localStorage 실패 시 대기 편집 유지·복구 후 복원, 6g DB 응답 전 새 편집이 이전 rec 로 덮어쓰이지 않음, 6h DB 실패·기기 보관함 성공 시 최신 스냅샷 저장, 6i A 저장 실패→B 전환→B 저장 성공에도 A 메모리 전용 경고 유지·B 화면 격리·beforeunload 이탈 경고·pagehide 재저장, 6j A 재로그인 시 이전 epoch 레코드 재바인딩 후 실제 계정 DB 저장, 6k 재로그인 재바인딩 직후 900ms 대기 중 memoryOnly·failed 유지·beforeunload 경고·pagehide 재저장 시도(실패 지속 시 유지, 복구 시 저장), 6l two-order(순서 1 A 일반→B memoryOnly / 순서 2 B memoryOnly→A 일반) 모두 memoryOnlyPending 1·탭 닫기 방지 경고 우선 표시·beforeunload, 6m DB 응답 보류(in-flight) 중 memoryOnly 레코드 pending 고정·beforeunload preventDefault·pagehide 재저장 시도(실패 시 유지, 복구 시 durable)·중복 전송 0, 6n in-flight 중 계정 전환 시 다른 계정 화면·보관함에 내용 미노출·이전 계정 레코드 복원, 6o R7 표적(전송 중 옛 스냅샷 durable 상태에서 새 스냅샷 seq2 수정 → durable=false 비상속·beforeunload 경고 → 즉시 pagehide 저장소 실패 시 memoryOnly 유지·거짓 durable 없음 → 저장소 복구 시 최신 바이트 저장 → 옛 seq1 실패 응답 뒤 미부활·최신 보관본 유지), 6m P2(저장 중에도 memoryOnly 경고 우선), 6p R8 표적(pagehide 로컬 보관 후 pending 0·dirty false 라벨이 “계정 DB에 저장됨”이 아닌 “이 기기 보관함에 저장됨 — 계정 DB 미동기화”로 표시 → 합성 BFCache 복귀(pageshow persisted=true) 재큐 → in-flight 중 재발생 시 중복 전송 0 → DB 저장 성공 후 미동기화 해제·라벨 복귀 → 더 새로운 대기 편집을 옛 보관본으로 덮지 않음), 6q R8 전체 새로고침 복구(pagehide 로컬 보관본을 새 문서 로드 후 계정 DB로 재저장·최신 상태 반영·중복 행 0).
- 회귀 건수: 단위 83→92(+9), 브라우저 84→98(+14: 6p 11 · 6q 3).

### 참고 — 로컬 재현
```
export PATH=/workspace/tmp/node-v22.14.0-linux-x64/bin:$PATH
export PLAYWRIGHT_CORE=/workspace/tmp/pw/node_modules/playwright-core/index.mjs
export PW_EXE=/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell
export LD_LIBRARY_PATH=/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu:/workspace/tmp/syslibs/lib/x86_64-linux-gnu:$LD_LIBRARY_PATH
node tests/legal-register.test.mjs
node tests/legal-register.browser.mjs
```

## 6. 운영 반영 전 필요한 것 (PR 설명에도 명시)

1. **운영 반영 전 Supabase SQL 실행 필요** — Supabase 대시보드 → SQL Editor 에서 `supabase/hse_legal_registers.sql` 실행.
2. 그 전까지 정회원 저장은 이 기기의 계정 보관함(localStorage)으로 자동 fallback 되고 화면에 표시된다.
3. 실기기(iPhone Safari)에서 로그인 후 저장·PDF 인쇄 확인.
