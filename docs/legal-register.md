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
  - 준수율 = 준수 ÷ 평가 완료(준수+일부미흡+미준수) × 100. 비해당·미평가는 분모에서 제외(화면에 「평가 완료 N건 기준」 표시).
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
| **Excel(.xlsx)** | 「준수평가 요약」 (기본정보·법적 근거·ISO·KPI·법령별 준수율·반기 추이) + 「법규등록부·준수평가 상세」 (14열) + 「개선조치(미준수) 목록」. 기존 `js/kma-xlsx.js` (경량 무의존성 OOXML) 재사용. |
| **CSV** | UTF-8 BOM · 상세 14열 · 쉼표/따옴표/줄바꿈 이스케이프 |
| **PDF(인쇄)** | A4 세로 `@media print`. `#lrPrintRoot` 만 표시(나머지 화면 숨김). 평가 개요·요약·법령별 준수율·반기 추이·상세·개선조치·서명란(작성/검토/승인)·법적 근거·면책. Ctrl+P(`beforeprint`)도 지원. |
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
- 자동 저장: 변경 후 0.9초 디바운스 + [계정에 저장] 버튼. 다른 계정으로 바뀌면 저장 응답을 버린다(epoch 검사).
- 저장 데이터에는 사용자가 입력한 자기평가 내용만 담는다(법령 후보는 `lawsData.json` 에서 매번 읽음). 개인정보·회사 기밀 입력 금지 안내.

### SQL 마이그레이션 — `supabase/hse_legal_registers.sql`
- `period_year smallint check (2000~2100)`, `period_half text check ('H1','H2')`, `data jsonb`
- unique `(user_id, period_year, period_half)`, `updated_at` 트리거(`jsa_touch_updated_at` 재사용)
- RLS select/insert/update/delete `using (user_id = auth.uid())`, `grant ... to authenticated`, `revoke all from anon`

## 4. 파일

| 파일 | 내용 |
|---|---|
| `js/legal-register.js` (신규) | 순수 함수(카탈로그·추천·집계·필터·추이·복사·CSV·XLSX 시트·인쇄 HTML·예시·JSON 검증) + 브라우저 UI·인증·저장·내보내기 (`window.HLR`, Node `module.exports`) |
| `css/legal-register.css` (신규) | 패널 하위 탭 `.cl-subtab`, 카드·목록·대시보드·모바일·A4 인쇄(`@media print`) |
| `index.html` | `#panel-checklist` 하위 탭 2개로 재구성(기존 체크리스트 요소 보존), CSS/JS 연결, `go('checklist')` 에서 `HLR.boot()`, 상단 메뉴 라벨 3곳 + 도구 칩 라벨 갱신 |
| `supabase/hse_legal_registers.sql` (신규) | 계정 저장 테이블 DDL·RLS (운영 미적용) |
| `tests/legal-register.test.mjs` (신규) | 단위 126개 |
| `tests/legal-register.browser.mjs` (신규) | 실제 브라우저 137개 (데스크톱 1440 · 모바일 390) |
| `deliverables/legal-register/` | 스크린샷(guest/member/모바일), `sample-export.xlsx` · `.csv` · `sample-backup.json` · `sample-report-a4.pdf` |

## 5. 검증 결과

```
node tests/legal-register.test.mjs        # 126/126 통과
node tests/legal-register.browser.mjs     # 137/137 통과
```

- 단위: 법적 근거/ISO 문구, 카탈로그=lawsData 1:1, 프로파일 추천(조건별·없는 법령 0), 핵심의무·조항·직접 항목 등록/중복/삭제, 적용·판정·집계(준수율 분모), 필터·검색, 연도·반기 키·직전 반기 복사·추이, 예시 데이터, CSV BOM/이스케이프, XLSX 3시트 구조, 인쇄 HTML(XSS 이스케이프 포함), JSON 왕복·정규화, SQL 정적 검사, index 연결·개인정보/회사명 0.
- 브라우저: 비회원 예시 배지·읽기 전용 잠금(80개 입력칸·버튼 disabled + 강제 클릭 차단), 기존 40항목 체크리스트 동작 보존, 정회원 로그인(`HSEAuth.testSession` + 합성 Supabase REST 가로채기) → 프로파일 추천 → 등록 → 판정·메모 → 필터 → 연도/반기 전환 → 직전 반기 복사 → 저장(upsert) → 새로고침 후 불러오기 → Excel(openpyxl 검증)·CSV·JSON·PDF(A4, 451KB) → 계정 DB 없음 fallback, 모바일 390 가로 넘침 0, JS 오류 0.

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
