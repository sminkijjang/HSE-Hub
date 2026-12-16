# PR #43 — HSE AI VOC 면제물질·비문·멀티턴·모바일 '← 뒤로' 겹침 실측 · 2026-12-16

**대상 트리: `fix/hse-ai-voc-context-backbar` (Draft 유지 · `main` 병합·Production 배포 없음)**
비교 기준선: `origin/main` @ `9eaf56a` (`git archive` 로 뽑은 정적 트리 = 수정 전)

측정 환경: Linux · Python 3.12 · Playwright · **Chromium headless shell**(`chrome-headless-shell`) · 각 트리를 `python3 -m http.server` 로 띄운 **로컬 정적 서버** · 모바일 `device_scale_factor 2` / `is_mobile` · PC 1배율.
Vercel Preview(`hse-hub-git-fix-hse-ai-voc-context-backbar-hse-hub1.vercel.app`)는 **Vercel Authentication(302)** 으로 막혀 있어 화면 측정은 로컬 트리로 했습니다(배포 자체는 성공 — PR 체크 `Vercel: pass`, Deployment has completed). Cloudflare Pages 미리보기(`fix-hse-ai-voc-context-backb.hse-hub-3zv.pages.dev`)는 `js/coming-soon.js` 가림 대상 호스트라 화면이 나오지 않습니다.

재현: [`tools/pr43_backbar_check.py`](tools/pr43_backbar_check.py) — `before|after --tree <root> --out <dir>`
원본 수치: [`before.json`](before.json) · [`after.json`](after.json)

---

## 1. 무엇을 쟀나

1. AI 패널(#hseAgentPanel)을 열고 **실제 답변처럼 긴 내용**을 대화창에 넣어 패널을 최대 높이까지 키운 뒤,
   좌측 하단 `← 뒤로` 알약(#hbBackBar)이 ① 패널 하단 안내 문구(.hb-ai-note) ② 헤더 를 가리는지
2. 겹침은 두 사각형의 **교집합 넓이(px²)**, 그리고 안내 문구 위에서 `elementFromPoint` 가 무엇을 집는지로 판정
3. 하위 페이지(edu.html) 390×844 — 패널을 닫으면 `← 뒤로` 가 **원래대로 돌아오는지**
4. 화면에서 두 번 질문했을 때 두 번째 요청 본문에 **앞선 대화(history)** 가 실리는지(요청 가로채기)

## 2. 실측 — 수정 전 → 후

### 2-1. 390×844 (제보 화면, IMG_9856 과 같은 상태)

| 항목 | 수정 전 | **수정 후** |
|---|---|---|
| 패널 | y 80 ~ 836 (374×756) | y 80 ~ 836 (같음) |
| 안내 문구(.hb-ai-note) | y 797 ~ 835 | y 797 ~ 835 |
| `← 뒤로` 알약 | y 786 ~ 830 · **표시** | **숨김** |
| 알약 ∩ 안내 문구 | **2,376 px²** | **0 px²** |
| 안내 문구 왼쪽 끝에서 집히는 요소 | **hbBackBar**(알약이 덮음) | **note**(문구 그대로 읽힘) |
| 판정 | **FAIL** | **PASS** |

수정 전 화면: [`before-390x844.png`](before-390x844.png) — 알약이 “근거 조문·원문 링크를 함께 보여 드립니다…” 첫 줄을 덮고 있습니다.
수정 후 화면: [`after-390x844.png`](after-390x844.png) — 안내 문구 두 줄이 모두 읽히고 알약은 사라집니다(패널 헤더의 `✕ 닫기` 사용).

### 2-2. 1440×900 (PC)

| 항목 | 수정 전 | **수정 후** |
|---|---|---|
| 패널 | x 980 ~ 1420 · y 172 ~ 812 | 같음 |
| `← 뒤로` 알약 | x 16 · y 842 ~ 886(기본 자리) | **같은 자리**(패널이 좌측 하단을 덮지 않으므로 올리지 않음) |
| 알약 ∩ 안내 문구 / 헤더 | 0 / 0 | 0 / 0 |

수정 전에는 JS 가 인라인 `bottom:738px` 를 넣어도 `css/unified.css` 의 `!important`(14px) 가 이겨 알약이 늘 바닥에 붙어 있었습니다(수치 `barCssBottom` 참고). 이번 수정으로 패널이 실제로 알약 자리를 덮을 때만 위로 올리고, 덮지 않으면 PC 는 종전 그대로입니다.

### 2-3. 하위 페이지(edu.html) 390×844 — 닫으면 돌아오는지

| 상태 | 수정 전 | **수정 후** |
|---|---|---|
| 패널 닫힘(스크롤 600px) | 표시 (y 786) | 표시 (y 786) |
| 패널 열림 | 표시 · 안내 문구와 **2,376 px² 겹침** | **숨김** · 겹침 0 |
| 패널 다시 닫힘 | 표시 | **표시**(원래대로) |

## 3. 대화 맥락(멀티턴) — 화면에서 확인

`/api/hse-agent` 요청을 가로채 본문만 확인(실제 AI 호출 없음).

| 요청 | 본문 `history` |
|---|---|
| 1) “아세톤 대기오염물질이야?” | 수정 전: 없음(필드 자체가 없다) / **수정 후: `[]`** |
| 2) “그건 VOC 대상이야?” | 수정 전: 없음 / **수정 후: `[{role:user, text:"아세톤 대기오염물질이야?"}, {role:assistant, text:"아세톤은 …면제물질이다."}]`** |

서버 쪽 판정은 단위 테스트(`tests/pr43_hse_ai_voc_exempt_multiturn.test.mjs`, 59건)에서 확인했습니다.

## 4. 스크린샷

- [`before-390x844.png`](before-390x844.png) — 수정 전, 알약이 안내 문구를 덮음
- [`after-390x844.png`](after-390x844.png) — 수정 후, 안내 문구 온전
- [`after-1440x900.png`](after-1440x900.png) — PC, 알약은 기본 자리
- [`after-chat-390x844.png`](after-chat-390x844.png) — 두 번째 질문까지 이어서 물은 화면
