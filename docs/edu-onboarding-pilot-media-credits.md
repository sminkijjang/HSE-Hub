# 채용 시 안전보건교육 제1교시 시범 교안 — 이미지 제작·권리·검수 기록

- 대상: `data/edu/common.json` → `courses.hire8.modules[0]` (제1교시 · 안전보건 법령과 근로자의 권리·의무)
- 작성: 2026-12-13 (rev.7) · 브랜치 `feat/edu-onboarding-pilot` · Draft PR #9
- 사용자(홍길동) 지시(2026-12-13): **검수한 사실적 이미지 3장을 실제로 적용**한다. 단 ① 손 든 자세가 어색한 첫 사진은 자세를 고치거나 TBM 설명 장면으로 캡션·표·나레이션을 맞추고, ② 니트 코팅 장갑이 회전체용으로 오해되지 않게 **일반 취급·조립용**으로 구분해 적고, ③ 초록 표시등은 **끄거나 정지 상태**로 고치고, ④ 회전체 주변 **"맨손 작업"을 대안처럼 쓰는 표현은 모두 제거**해 **접근 금지 · 설비 정지 · 격리(LOTO, 규칙 §92) 후 작업**으로 통일한다. 캡션 3곳에 `(교육용 이미지 · AI 생성)` 표기를 넣고, 16:9 WebP로 저장하며, 생성 도구·모델·프롬프트·생성일·상업적 사용 조건·SHA-256을 이 문서에 남긴다.

## 0. rev.7에서 바뀐 점

| 구분 | rev.5·rev.6 | rev.7 |
|---|---|---|
| 4·7·12장 그림 | 직접 작성한 SVG 도해 3장(`assets/edu/svg/*.svg`) | **사실적 사진 3장**(`assets/edu/onboarding/*.webp`, 1536×864, 16:9) |
| 캡션 | `(자체 제작 도해)` | `(교육용 이미지 · AI 생성)` 3/3 |
| 나레이션 | "화면의 도해는 … 직접 그린 것입니다", "교육용 도해입니다" | "화면의 사진은 …", "인공지능으로 만든 교육용 이미지입니다" |
| 표지 | 과정 공통 사진 대신 첫 장면 도해 | 같은 자리에 첫 장면 **사진**(TBM), 캡션 `작업 전 TBM 장면 — 교육용 이미지 · AI 생성` |
| 메타 | `이미지 자체 제작 SVG 3장` | `이미지 AI 3장·images·SHA media-credits.md`, 이미지 `AI 생성 3장 — 상업조건 미확인, 교육용` |
| 회전체 장갑 문구 | 12장 원칙에 "맨손·공구·설비 정지 후" | **"맨손" 전부 삭제** — 접근 금지 · 설비 정지 · 격리(규칙 §95·§92) |
| 기존 SVG 자산 | 저장소에 유지 | **삭제**(같은 브랜치 이전 커밋에 남아 있음 — §6) |

## 1. 적용 자산 3종

| 장 | 원본(검수용 PNG) | 보정 | 적용 파일(WebP) | SHA-256 |
|---|---|---|---|---|
| 4 (우리 현장 첫 장면) | `01-tbm-briefing.png` 2200.9KB `ea20e87b…597f9` | 손 든 자세 제거(재생성 편집) → `edit-01-tbm.png` `7ac40cb2…d4144` | `assets/edu/onboarding/onb-briefing.webp` 114,812B | `fdbc595039a49182bbe04e45edd4c1fdfd6dc43310e3c912f3b4e183860710a9` |
| 7 (작업 전 5단계) | `02-estop-inspection.png` 2303.7KB `88b3113f…ad0` | 초록 표시등 → 소등(정지 상태) → `edit-02-estop.png` `67b0b822…f1` | `assets/edu/onboarding/onb-estop.webp` 116,766B | `84f6d809b0851a4b8640ac45e1f9ed7ddad1db26f2ee6b71c3870bd83323a816` |
| 12 (보호구) | `03-ppe-4items.png` 2628.3KB `57c5f6ba…9511` | 없음(그대로) | `assets/edu/onboarding/onb-ppe.webp` 154,010B | `70dc249622ff22aa4e51f5039913010fd0baa67e77a1b2ef52b21f6a41c855ec` |

- 16:9 크롭: 원본 1536×1024(3:2) → **1536×864**. 4·7장은 위쪽 기준(offset y=0)으로 잘라 벽면 표지·작업자 머리와 손끝·라벨이 모두 남게 했고, 12장은 y=80으로 잘라 안전모 꼭대기와 안전화 바닥에 여백을 남겼습니다. 잘린 곳에 사람 얼굴·표지 글자·버튼이 걸리지 않습니다.
- 저장: Pillow `WEBP quality=84, method=6`. 웹은 `aspect-ratio:16/9; object-fit:contain`이라 레터박스가 생기지 않고, PPTX는 1200×675(장면 1400×788) JPEG로 변환되지만 원본이 16:9라 **비율 차이 0.06% 이하**입니다.

## 2. 장면 구성과 기준 (육안 검수)

### 2.1 4장 — 작업 전 TBM

| 요소 | 사진에 있는 것 | 기준 |
|---|---|---|
| TBM 진행자 | 흰 안전모·턱끈, 남색 작업복, 클립보드 체크리스트, 왼쪽에서 설명 | 반장이 위험요인·조치·보고 대상을 설명하는 장면 |
| 작업자 4명 | 흰 안전모 1·노란 안전모 2·여성 1, 남색 작업복·반사띠, 서서 청취 | 인원 4명을 캡션·표와 일치. **손 든 사람 없음**(자세 보정) |
| 벽면 표지 | **안전모 착용**(파란 원·안전모), **출입금지**(빨간 원·사선) — 한글 정확 | 국내 현장 표지 취지, 기업·기관 로고 없음 |
| 설비 | 유리 방호문 너머 롤러·배관, 노란 바닥선 | 방호된 설비, 회전체에 사람 손이 닿지 않음 |

- 보정 프롬프트(4장): "Remove the raised bare hand in the middle of the scene. The worker in the yellow hard hat now stands with his arms relaxed down by his sides, no hand raised, naturally listening to the briefing. Keep every other person, face, uniform, hard hat, wall sign, clipboard, background machinery, lighting and framing exactly the same."
- 보정 전에는 노란 안전모 작업자의 손이 얼굴 옆에 떠 있는 형태로 어색했고, 보정 후 네 명이 서서 듣는 자연스러운 TBM 구도가 됐습니다.

### 2.2 7장 — 비상정지 확인

| 요소 | 사진에 있는 것 | 기준 |
|---|---|---|
| 작업자 | 흰 안전모·턱끈·보안경, 남색 작업복, **장갑 없음** | 회전체 옆 장갑 없음(§95 취지) |
| 비상정지 | 노란 기둥의 빨간 머시룸 버튼, 라벨 **`비상정지`** 정확 | 방호울 **밖**에서 손끝으로 확인 |
| 표시등 | 기둥 위 램프 — **소등(초록 불빛 없음)** | 초록 점등은 '가동 중'으로 오인될 수 있어 소등. 캡션·나레이션에 "표시등 꺼진 정지 상태" 명시 |
| 설비 | 투명 방호울 안쪽 회전 롤러 | 손이 방호울 안으로 들어가지 않음, 안전거리 유지 |
| 바닥 | 노란 바닥선 | 작업자 구역과 설비 구역 분리 |

- 보정 프롬프트(7장): "Turn off the green indicator lamp on the yellow post: the lamp lens becomes dark and unlit with no green glow, showing that the machine is stopped and de-energized. Keep the black lamp housing, the yellow post, the white label reading 비상정지, the red emergency stop button, the worker finger, the clear guard fence, the rollers behind it, the floor line and the lighting exactly the same."

### 2.3 12장 — 보호구 4종

| 요소 | 사진에 있는 것 | 기준 |
|---|---|---|
| 안전모 | 흰 안전모, 턱끈 늘어뜨림 | 표의 점검 항목(턱끈·모체)과 연결 |
| 보안경 | 검정 테·투명 렌즈 | 렌즈 흠집·밀착 |
| 안전장갑 | 회색 **니트 코팅 장갑** 한 켤레 | **일반 취급·조립용**으로 명시(§2.4) |
| 안전화 | 검정 안전화 한 켤레 | 바닥 마모·미끄럼 |
| 배치 | 왼쪽부터 안전모 → 보안경 → 장갑 → 안전화 | 표 순서(안전모·안전화·보안경·안전장갑)와 **다르므로** 캡션·나레이션은 "왼쪽부터" 사진 순서를 말하고, 표는 선정 기준 순서를 유지 |

### 2.4 니트 장갑 오해 방지 — 문구 4곳

| 위치 | 문구 |
|---|---|
| 캡션 | `안전모·보안경·장갑·안전화 — 장갑은 취급·조립용, 회전체 금지 (교육용 이미지 · AI 생성)` |
| 본문(원칙 4줄) | `회전체·협착 — 면장갑·헐거운 장갑 금지, 밀착 장갑만(규칙 제95조)` / `회전체·끼임 작업 — 접근 금지, 설비 정지·격리 후(규칙 제92조)` |
| 표(선정 기준) | `베임·접촉 보호 — 일반 취급·조립용` |
| 나레이션 | "사진 속 장갑은 베임과 마찰을 막는 일반 취급·조립용 장갑입니다. 회전체나 끼임 위험이 있는 작업에는 이 장갑을 쓰지 않습니다." + "손이 회전체에 닿아야 하는 작업은 접근하지 않는 것이 원칙입니다. 작업이 필요하면 운전을 정지하고 기동장치를 잠그고 격리한 뒤에 합니다(규칙 제92조)." |

### 2.5 "맨손" 표현 제거

| 장 | rev.6까지 | rev.7 |
|---|---|---|
| 7 캡션 | `방호덮개 밖 안전거리에서 맨손` | `방호울 밖, 표시등 꺼진 정지 상태` |
| 7 나레이션 | "맨손으로 비상정지 버튼을 확인하는" | "손끝으로 확인하는", "안쪽 점검은 운전을 정지하고 기동장치를 잠근 뒤, 격리한 상태에서만" |
| 12 원칙 | "손이 회전체에 닿는 작업 — 맨손·공구·설비 정지 후" | "회전체·끼임 작업 — 접근 금지, 설비 정지·격리 후(규칙 제92조)" |
| 12 나레이션 | "장갑 없이 맨손과 공구로 하거나 설비를 세우고 잠근 뒤" | "접근하지 않는 것이 원칙 … 운전을 정지하고 기동장치를 잠그고 격리한 뒤" |

- `audit_grep.py`가 제1교시 JSON·SVG·PPTX에서 `맨손` **0건**을 검사합니다(문서는 감사 결과를 인용하므로 집계 제외).

## 3. 캡션·나레이션·표 일치

| 장 | 캡션(화면·PPTX 동일) | 나레이션 첫 문장 | 표·목록 |
|---|---|---|---|
| 4 | `작업 전 TBM — 반장 설명과 작업자 확인 장면 (교육용 이미지 · AI 생성)` | "화면의 사진은 작업 전 티비엠, 즉 작업 전 안전점검회의 장면입니다." | 구성 요소 4개(TBM 진행자·작업자 4명·현장 표지·보호구) |
| 7 | `비상정지 확인 — 방호울 밖, 표시등 꺼진 정지 상태 (교육용 이미지 · AI 생성)` | "화면의 사진은 … 멈춰 있는 설비의 비상정지 버튼을 손끝으로 확인하는 모습입니다." | 5단계 표 4단계(정지·잠금 후 덮개·급정지·인터록), 허가·TBM |
| 12 | `안전모·보안경·장갑·안전화 — 장갑은 취급·조립용, 회전체 금지 (교육용 이미지 · AI 생성)` | "화면의 사진은 작업대 위에 … 네 가지를 나란히 놓은 모습입니다. 왼쪽부터 …" | 보호구 표 4행, 계측기 3종, 원칙 4줄 |

- 캡션 3/3에 `(교육용 이미지 · AI 생성)` 표기, `자체 제작 도해` **0건**(`audit/grep-audit.json`의 `checks`).
- PPTX 본문에 `AI 생성` **4회**(표지 캡션 1 + p06·p09·p14 3), `자체 제작 도해` **0회**.

## 4. 검수 결과 (원자료)

| 검사 | 방법 | 결과 |
|---|---|---|
| 사진 육안 | 원본·보정본을 `read_file`로 직접 확인, 손·표시등·장갑·한글 라벨 확대 크롭 확인 | 어색한 손 0(4장), 초록 불빛 0(7장), 깨진 한글 0, 기업 로고 0, 회전체 위험점에 손 0 |
| 웹 1440·390 | `audit/web_shots.py` — 15장×2뷰포트 | JS 오류 0, 캡션 잘림 0(3장 모두 34px 고정 높이 안), 가로·세로 넘침 0 |
| 레이아웃 180행 | `audit/layout_probe.py` — 6과정×15장×2뷰포트 | 가로 0 · 세로 0 · 글자 잘림 0 · 상자 넘침 0 · 겹침 0 |
| PPTX | `audit/pptx_probe.py` — 17장 생성 | 17장·노트 17/17·말줄임 0·경계 이탈 0·텍스트 상자 필요 높이 초과 0, 삽입 사진 3장 비율 1.7766~1.7778 |
| PPTX 육안 | LibreOffice 26.2 → PDF → `pptx_render/p01`~`p17.png` | 17장 전수 확인(표지·p06·p09·p14 사진 삽입, 메타 7행 모두 표시) |

## 5. 권리·출처 (생성 기록)

| 항목 | 기록 |
|---|---|
| 생성 도구 | 이 작업 환경의 **`images` 명령**(이미지 생성·편집) |
| 모델 | **미확인** — 명령이 모델명·버전을 출력하지 않습니다. 대체 근거(공급자 문서)도 이번 작업에서 확인하지 못했습니다. |
| 생성일 | 2026-12-13 (원본 3장 생성 04:12~04:13, 4·7장 보정 편집 04:40 전후) |
| 프롬프트 | ① "Korean manufacturing plant, morning TBM, navy uniforms, hard hats with chin straps, clipboard checklist, wall sign reading 안전모 착용·출입금지, no logos" ② "Korean worker, bare hands, fixed guard fence, red emergency stop on yellow post, rollers behind guard, machine stopped, label 비상정지, no gloves, no logos, no accident" ③ "top-down PPE still life, white hard hat with chin strap, clear safety glasses, snug gray-blue gloves, black steel-toe boots, no text, no logos" ④·⑤ 보정 프롬프트는 §2.1·§2.2에 원문 그대로 |
| 상업적 사용 조건 | **미확인** — 생성 도구의 이용약관·상업적 이용 범위·재배포 조건·AI 생성물 표시 의무를 확인하지 못했습니다. 사내 교육 배포 전 약관 확인이 필요합니다. |
| AI 표기 | 캡션 3곳 + 표지 + 나레이션("인공지능으로 만든 교육용 이미지")에 표기 |
| SHA-256 | §1 표(원본 PNG·보정 PNG·적용 WebP 8개 값). 저장소에는 적용 WebP 3장만 들어갑니다. |
| 제3자 요소 | 원본 PNG·보정본·적용본 모두 기업·기관 로고 0, 실존 인물 초상 0(생성 인물). 사진에 한국어 표지·라벨 글자가 포함됩니다(`안전모 착용`, `출입금지`, `비상정지`). |
| 라이선스 | 저장소 내부 교육 자료로 사용. 위 "상업적 사용 조건 미확인"이 해소될 때까지 외부 배포·판매에 쓰지 않습니다. |

- 검수용 원본 PNG와 보정 PNG는 `deliverables/2026-12-13-pr9-photo-preview/`(1차)·`work/pr9-photo/`(보정)에 있고 **저장소에는 넣지 않았습니다**. 위 SHA-256으로 동일성을 확인할 수 있습니다.

## 6. 기존 자산 처리

- `assets/edu/svg/onb-briefing.svg`·`onb-site.svg`·`onb-ppe.svg`를 **삭제**했습니다(rev.7 커밋). 같은 브랜치 이전 커밋(`438159d`)에서 복구할 수 있습니다: `git show 438159d:assets/edu/svg/onb-site.svg > onb-site.svg`.
- rev.4의 AI 사진(`assets/edu/onboarding/onb-*.webp`)은 rev.5에서 삭제됐고, rev.7에서 **같은 경로에 새 16:9 WebP**를 넣었습니다. 파일명이 같으므로 `js/edu.js`의 `ASSET_V`를 `20261213-r7`로, `edu.html` 스크립트 쿼리도 같은 값으로 올려 캐시된 옛 이미지가 뜨지 않게 했습니다.
- 인라인 도해 `js/edu-svg.js`(`onb-rights`·`onb-stop5`·`onb-estop`)는 6·10·11장이 계속 쓰므로 그대로 둡니다.

## 7. 재현

```bash
python3 docs/qa-evidence-onboarding-2026-12-13/audit/audit_grep.py
python3 docs/qa-evidence-onboarding-2026-12-13/audit/web_shots.py
python3 docs/qa-evidence-onboarding-2026-12-13/audit/layout_probe.py
python3 docs/qa-evidence-onboarding-2026-12-13/audit/pptx_probe.py
python3 scripts/verify_edu_symbols_qa.py
```

- 16:9 크롭·WebP 변환은 Pillow 한 줄입니다: `Image.open(png).convert('RGB').crop((0, off, 1536, off+864)).save(webp, 'WEBP', quality=84, method=6)` (4·7장 `off=0`, 12장 `off=80`).
