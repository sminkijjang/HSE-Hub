# PR #8 검증 증거 — 3차 보완(모달 닫기 44×44·긴 모달 헤더 도달·병합 방식/롤백 정합) · 2026-12-13

**이 문서가 가리키는 트리: `feat/design-stage1-shell` @ `6cc8e90` (3차 코드) — 아래 표의 문서 커밋.**
**Draft 유지 · `main` 병합·Production 배포 없음.** 이 PR은 정적 파일(html/css/js/data/docs)만 바꾸며 `api/`·`supabase/`(스키마·권한) 변경이 없습니다.

| 트리 | 커밋 | 설명 |
|---|---|---|
| `main` | `19a4234` | PR #7 병합 지점 = **병합 직전 기준선(백업 지점)** |
| `prerebase` | `54ca39d` | rebase 전 PR #8 HEAD |
| `prev_head` | `3487482` | 3차 보완 **전** PR #8 HEAD |
| `head` | **`6cc8e90`** | 3차 보완 **후** (모달 닫기 44×44·긴 모달 헤더 도달) |

측정 환경(모든 수치 공통): Linux 6.12.118-guest-1.2 x86_64(Debian 계열, glibc 2.41) · Python 3.12.16 · Playwright 1.65.3 · **Chromium headless 159.0.8154.6**(`chrome-headless-shell`) · 각 트리를 `python3 -m http.server` 로 띄운 **로컬 정적 서버**(라이브 아님) · `device_scale_factor 1`.
재현 스크립트: [`tools/`](tools/) — 아래 7절.

---

## 1. 수강 규칙 버튼 터치 영역 (지시 1)

### 1-1. 무엇을 바꿨나

`css/components.css` 에 `.hb-tap` 을 추가하고 `edu.html` 의 두 버튼에 붙였습니다.

```css
@media (max-width: 900px), (pointer: coarse) {
  .hb-tap { position: relative; }
  .hb-tap::after { content:''; position:absolute; left:50%; top:50%;
    transform:translate(-50%,-50%);
    width:max(100%, var(--hb-touch)); height: var(--hb-touch); }  /* --hb-touch: 44px */
}
```

- **보이는 알약 크기는 그대로** 두고, 버튼 중심에 **투명한 44×44 터치 판**을 덧댔습니다.
  (알약 자체를 44px 높이로 키우면 `내 수료증`·`엄격 모드` 31px 칩과 높이가 어긋나 한 줄이 들쭉날쭉해집니다. 지시의 두 번째 방법인 "투명 hit-area 확장으로 시각적 레이아웃이 깨지지 않게"를 택했습니다.)
- 적용 범위는 **≤900px 또는 거친 포인터(터치 기기)**. 마우스로 쓰는 PC(>900px, fine pointer)는 종전과 똑같습니다.
- 투명 판은 실제로 눌립니다: 판의 가장자리(보이는 박스 위쪽 19px 지점)를 클릭해 모달이 열리는 것을 확인했습니다(`edgeClickOpensModal` = **true**. 보완 전 같은 지점 클릭은 **false**).

### 1-2. 실측 — 보이는 박스(boundingBox)와 실제 누를 수 있는 범위

`elementFromPoint` 로 중심에서 1px씩 넓혀, 그 요소가 계속 잡히는 거리까지 재는 방식입니다(`tools/tap_targets.py`).

| 요소 | 뷰포트 | 보이는 박스 전 | 보이는 박스 후 | 실제 터치 판 전 | **실제 터치 판 후** |
|---|---|---|---|---|---|
| `#btnEduRules` (카탈로그) | 320×568 | 89×31.3 | 89×31.3 | 90×32 | **90×44** |
| 〃 | 360×640 | 89×31.3 | 89×31.3 | 90×32 | **90×44** |
| 〃 | 390×844 | 89×31.3 | 89×31.3 | 90×32 | **90×44** |
| 〃 | 768×1024 | 89×31.3 | 89×31.3 | 90×32 | **90×44** |
| 〃 | 900×1000 | 89×31.3 | 89×31.3 | 90×32 | **90×44** |
| 〃 | 901×1000 · 1440×900 | 89×31.3 | 89×31.3 | 90×32 | 90×32 (PC 규칙, 변화 없음) |
| 〃 | 가로 844×390 · 667×375 | 89×31.3 | 89×31.3 | 90×32 | **90×44** |
| `#btnEduRulesPlayer` (플레이어) | 320×568 · 360 · 390 | 32×20.8 | 32×20.8 | 32×22 | **44×44** |
| 〃 | 768 · 900 | 79×23.3 | 79×23.3 | 80×24 | **80×44** |
| 〃 | 901 · 1440 | 79×23.3 | 79×23.3 | 80×24 | 80×24 (변화 없음) |
| 〃 | 가로 844×390 · 667×375 | 79×23.3 | 79×23.3 | 80×24 | **80×44** |

- 두 버튼 모두 **세로 44px 이상**을 확보했습니다(WCAG 2.5.5 Target Size · Apple HIG 44pt).
- 가로 값(90 / 44 / 80)은 보이는 알약 폭이 44보다 넓어서 그대로입니다 — 짧은 쪽이 44 이상이면 충분합니다.

증거: [`rules_btn_320.png`](rules_btn_320.png)(점선이 실제 터치 판) · [`rules_btn_390.png`](rules_btn_390.png) · [`player_rules_btn_360.png`](player_rules_btn_360.png) · [`rules_btn_1440.png`](rules_btn_1440.png)(PC는 종전 그대로)

### 1-3. 확대 후 레이아웃

- 투명 판은 절대 배치라 주변 칩을 밀지 않습니다. 4페이지 × 9뷰포트에서 **가로 넘침 0px**(2절).
- 1440px 에서 이번 커밋의 픽셀 변화는 **0.000%** — PC 화면은 한 픽셀도 바뀌지 않았습니다(4절).

---

## 2. 다중 해상도 · 가로 화면 · 메뉴/모달 열림 (지시 2)

`tools/qa_matrix.py`. 뷰포트 9종 × 4페이지 = **36 케이스**, 여기에 메뉴 열림 36 + 모달 열림 18 = **총 90 상태**를 측정했습니다.
상세 원본: [`verify-summary.json`](verify-summary.json)

### 2-1. 기본 상태 — 4페이지 × 9뷰포트

| 뷰포트 | 가로 넘침 | JS 오류 | 콘솔 오류 | 네트워크 실패(로컬 한정) |
|---|---|---|---|---|
| 320×568 | **0px** | **0** | **0** | index 1건(`/api/live-news` 404)* |
| 360×640 | **0px** | **0** | **0** | index 1건 |
| 390×844 | **0px** | **0** | **0** | index 1건 |
| 768×1024 | **0px** | **0** | **0** | index 1건 |
| 900×1000 | **0px** | **0** | **0** | index 1건 |
| 901×1000 | **0px** | **0** | **0** | index 1건 |
| 1440×900 | **0px** | **0** | **0** | index 1건 |
| 가로 844×390 | **0px** | **0** | **0** | index 1건 |
| 가로 667×375 | **0px** | **0** | **0** | index 1건 |

- `documentElement.scrollWidth - clientWidth` 가 9뷰포트 모두 **0**. 화면 밖으로 나간 요소도 0개.
- `*` `/api/live-news` 404는 **로컬 정적 서버에 서버리스 함수가 없어서** 생기는 것이고, 라이브·Preview 에서는 발생하지 않습니다. 응답 404 1건과 그에 대한 콘솔 메시지 1건이 함께 잡혀 `verify-summary.json` 에는 뷰포트당 2건(합계 18)으로 집계됩니다. JS 예외(`pageerror`)는 전 케이스 0.
- **같은 조건에서 `main`(`19a4234`)·`prerebase`(`54ca39d`)도 36케이스 모두 넘침 0·JS 오류 0** → 이번 보완이 새 오류를 만들지 않았습니다.

### 2-2. 모바일 메뉴(드로어) 열림 — 36상태

| 항목 | 결과 |
|---|---|
| 가로 넘침 | **전부 0px** |
| 메뉴 열림(`body.hb-menu-open`) | 36/36 true |
| 「전체 메뉴」 토글 다시 누르면 닫힘 | **36/36 true** (닫기 동작 확인) |
| 토글이 가려지지 않고 눌리는지(hitTest) | **36/36 true** |
| JS 오류 | 0 |

증거: [`menu_index_320.png`](menu_index_320.png) · [`menu_edu_360.png`](menu_edu_360.png) · [`menu_risk_360.png`](menu_risk_360.png) · [`menu_edu_844x390.png`](menu_edu_844x390.png)

**⚠ 이 과정에서 결함 1건을 찾아 고쳤습니다 — 하위 페이지에서 오버레이가 헤더를 덮음**

- 증상: `edu.html`·`risk.html`·`jsa.html` 에서 메뉴를 열면 어둡게 덮는 오버레이(`body.hb-menu-open::before`, z 38)가 **헤더와 「전체 메뉴」 토글까지 덮어** 토글이 눌리지 않았습니다(Playwright 실제 클릭도 `<body> … intercepts pointer events` 로 실패).
- 원인: 하위 페이지는 고정 헤더를 피하려고 `body[data-hb-page] .hb-header { position: static }` 인데, **`static` 이면 `z-index: 40` 이 무시**되어 오버레이(38)보다 아래로 깔립니다. `index.html`(sticky 헤더)은 정상이라 그동안 드러나지 않았습니다.
- 수정: `position: static` → **`position: relative`**. 위치를 옮기지 않으므로 레이아웃은 그대로이고(문서 높이 동일), 쌓임 맥락만 생겨 헤더가 오버레이 위에 옵니다.
- 확인: 보완 전 `hitTest = false`(edu·risk·jsa 전 뷰포트) → 보완 후 **`true` + 클릭으로 닫힘**. 비교: [`menu_edu_before_360.png`](menu_edu_before_360.png)(헤더가 회색으로 덮임) ↔ [`menu_edu_360.png`](menu_edu_360.png)(정상).

### 2-3. 수강 규칙 모달 열림 — 18상태

카탈로그 `#btnEduRules` → 모달, 플레이어(`edu.html#/learn/hire8/1`) `#btnEduRulesPlayer` → 모달, 각 9뷰포트.

| 항목 | 결과 |
|---|---|
| 모달 열림 | 18/18 true |
| 가로 넘침(모달 포함) | **전부 0px** |
| 닫기(✕) 가려짐 없이 눌림 / 눌러서 닫힘 | **true / true** |
| 플레이어 화면 자체의 가로 넘침 | **0px** (가로 667×375 포함) |
| JS 오류 | 0 |

증거: [`rules_modal_320.png`](rules_modal_320.png) · [`rules_modal_390.png`](rules_modal_390.png) · [`player_rules_modal_360.png`](player_rules_modal_360.png) · [`rules_modal_844x390.png`](rules_modal_844x390.png)(가로 화면)

> **→ 3차 보완에서 해결했습니다(아래 2-4).** 모달 닫기 ✕ 9개를 모두 **44×44** 로 넓히고, 그 과정에서 **320×568 상세 모달의 닫기 버튼이 화면 위로 잘려 스크롤로도 닿지 않던 결함**을 찾아 함께 고쳤습니다.

### 2-4. 모달·플레이어 닫기(✕) 44×44 — 3차 보완 (지시 5)

`tools/modal_close_tap.py`. 요구 뷰포트 **320 · 360 · 390 · 768 · 900 · 가로 844×390 · 가로 667×375** × 닫기 버튼 **9개**(모달 7 + 플레이어 2) = **63케이스**를 실측했습니다. 901·1440(마우스 PC)은 참고값입니다.

**무엇을 바꿨나**

- 닫기 버튼 9개에 `.hb-tap`(투명 44×44 터치 판)을 붙였습니다 — 보이는 ✕ 박스는 그대로 두고 누를 수 있는 범위만 넓힙니다.
  - `index.html`: `#detailModal`·`#authModal`·`#writeModal`·`#boardDetailModal` 닫기
  - `edu.html`: `#settingsModal`(수강 규칙)·`#videoModal`(공단 영상)·플레이어 헤더 닫기
  - `risk.html`: 플레이어 헤더 `#btnClosePlayer` · `jsa.html`: `#jsaModalClose`
- **`shrink-0` 추가** — 긴 제목에서 플렉스가 닫기 버튼을 32→17px 로 줄여 터치 판이 제목과 **1.5px 겹치던** 문제(jsa 미리보기 실측)를 없앴습니다.
- **`div.hb-modal { align-items: safe center }`** — `items-center` 로 가운데 정렬한 모달은 카드가 화면보다 길면 **위쪽이 잘려 닫기 버튼이 화면 밖으로 나가고 스크롤로도 닿지 않습니다**. `safe center` 는 들어갈 때는 지금처럼 가운데, 넘칠 때는 위에서부터 배치합니다(Tailwind `items-center` 보다 특이도 우선).
- `components.css?v=20261213-s5` (4페이지 캐시 갱신).

**실측 결과 — 63/63 통과**

| 항목 | 결과 |
|---|---|
| 모달 열림 | **63/63** |
| 닫기 버튼 실제 hitArea **≥44×44** | **63/63** (아이콘 ✕ 32×32 → **hit 44×44**, 글자 「닫기」 58×32 → **hit 58×44**) |
| 겹침(모달 제목·다른 버튼) | **0/63** (겹친 사례 0) |
| 가로 넘침(모달 열린 상태) | **0px** (63/63) |
| JS 예외 | **0** |
| 터치 판 가장자리(보이는 박스 바깥 4px) 클릭 → 닫힘 | **63/63** |
| 케이스 오류 | **0** |

| 닫기 버튼 | 보이는 박스 | 실제 hitArea(7뷰포트 동일) |
|---|---|---|
| `#settingsModal` 수강 규칙 ✕ | 32×32 | **44×44** |
| `#videoModal` 공단 영상 ✕ | 32×32 | **44×44** |
| `edu` 플레이어 헤더 ✕ | 32×32 | **44×44** |
| `risk` 플레이어 `#btnClosePlayer` | 32×32 | **44×44** |
| `#detailModal` 상세 ✕ | 32×32 | **44×44** |
| `#authModal`·`#writeModal`·`#boardDetailModal` 「✕ 닫기」 | 58×32 | **58×44** |
| `#jsaModalClose` JSA 미리보기 × | 32×32 | **44×44** |
| 901·1440 (마우스 PC, 참고) | 32×32 / 58×32 | 32×32 / 58×32 — **설계상 그대로**(≤900·거친 포인터에만 판 적용) |

- **화면 회귀 0**: 3차 보완 전(`3487482`) 대비 full_page 픽셀 비교 8조합(index·edu·risk·jsa × 1440·390) **전부 0.000%(차이 0픽셀)**, 문서 높이도 동일. 터치 판은 투명하고 `hb-modal` 은 모달이 열릴 때만 작용합니다. 원본 `verify-summary.json` 의 `pixel_3rd`.

증거(점선 = 실제 44×44 터치 판, 헤더 크롭): [`modal/`](modal/) — 예: [수강 규칙 320](modal/mclose_edu_rules_320x568.png) · [상세 모달 320](modal/mclose_index_detail_320x568.png) · [JSA 320](modal/mclose_jsa_modal_320x568.png) · [가로 844×390](modal/mclose_edu_rules_land844x390.png) · 카드 전체: [수강 규칙 320](modal/card_edu_rules_320.png) · [상세 모달 320](modal/card_index_detail_320.png)

**⚠ 이 과정에서 찾은 결함 1건(수정 포함) — 320×568 상세 모달의 닫기 버튼이 화면 밖**

- 증상: `index.html` 상세 모달(`#detailModal`)이 320×568·360×640에서 카드 높이 667·718px > 화면이라, `items-center` 가운데 정렬 때문에 카드 위쪽이 화면 밖으로 나갔고 **스크롤을 올려도 닿지 않았습니다**(`scrollTop=0`, 닫기 버튼 `top=-32.5px`, `elementFromPoint` 로도 잡히지 않음). 테슬라·아이폰 세로에서 ✕ 를 누를 수 없는 상태입니다.
- 수정: `div.hb-modal { align-items: safe center }` — 카드가 넘칠 때만 위에서부터 배치.
- 확인: 320에서 카드 top **-49.5 → 48px**, 닫기 버튼 top **-32.5 → 65px**, hitArea **44×44**, 판 가장자리 클릭으로 닫힘 **true**. 1440에서는 종전대로 가운데(카드 top 119.8px).

**인접 버튼 겹침 0 (앞서 붙인 `#btnEduRules`·`#btnEduRulesPlayer` 포함)**

| 뷰포트 | `#btnEduRules` hitArea | 인접 버튼 겹침 | 최소 간격 | `#btnEduRulesPlayer` hitArea | 인접 버튼 겹침 | 최소 간격 |
|---|---|---|---|---|---|---|
| 320·360·390 | 90×44 | **0** | 7.5px (`내 수료증`) | 44×44 | **0** | 2px (플레이어 닫기 판) |
| 768·900·가로 844×390·667×375 | 90×44 | **0** | 7.5px | 80×44 | **0** | 7.5px |

원본: [`verify-summary.json`](verify-summary.json) 의 `buttons.neighbors`·`modal_close`

---

## 3. 접근성 재확인 (본문 바로가기 · aria-current)

`tools/a11y_check.py`, 4페이지 × 390/1440 = 8케이스, **`02578cc` 트리에서 다시 측정**했습니다.

- 첫 `Tab` → `.hb-skip`「본문으로 바로가기」 포커스·화면 상단 노출: **8/8**
- `Enter` → `<main id="mainWrap" tabindex="-1">` 로 포커스 이동: **8/8**
- `aria-current="page"` 는 DOM 에 **정확히 1개**. 390px 에서는 접히는 「전체 메뉴」 안에 있어 기본 상태에선 숨김(0) → 메뉴를 열면 1개 노출(`aria-expanded=true`). 중복 없음.
- 원본: [`a11y-skip-aria.json`](a11y-skip-aria.json)

PR #7 기능(사진 `object-fit: contain`·16:9) 공존은 이번 커밋에서 다시 재확인: 아래 4절 픽셀 비교의 `vs_prerebase` 가 `edu` 만 다르고(`risk`·`jsa`·`index` 0.000%) 문서 높이가 같으므로 레이아웃 영향이 없습니다. 사진 카드 화면: [`edu_crane_L9_390.png`](edu_crane_L9_390.png) · [`risk_a02_media_390.png`](risk_a02_media_390.png)

---

## 4. 픽셀 비교 — 방법·환경과 **정정된** 수치 (지시 3)

### 4-1. 방법(그대로 재현 가능)

`tools/pixel_capture.py` → `tools/pixel_compare.py`

1. 각 트리를 `python3 -m http.server` 로 띄우고 Playwright **Chromium headless 159.0.8154.6**, viewport 1440×900 / 390×844, **DPR 1** 로 연다.
2. **모든 `@font-face` 를 강제 로드**(`document.fonts[*].load()`) → `document.fonts.ready` → `img[loading=lazy]` 를 eager 로 → 페이지 끝까지 스크롤 후 맨 위 복귀 → 모든 `<img>` 의 `complete` 대기(최대 20초, 깨진 이미지 수 기록) → `transition/animation` 무력화 → 800ms 대기.
3. `full_page` 스크린샷(PNG).
4. 두 PNG 의 **겹치는 영역**에서 **채널(RGB)별 최대 차이 > 14/255** 인 픽셀 비율(%). 페이지 높이가 다르면 짧은 쪽까지만 비교하고 두 높이를 함께 기록.

**왜 2번(폰트 대기)이 중요한가:** 이 사이트는 `Noto Sans KR` 을 `display=swap` 으로 불러옵니다. 폰트 교체를 기다리지 않으면 **같은 트리를 세 번 캡처해도 `index` 가 0.382%~1.839%(390) 흔들렸습니다.** 위 절차로 고정한 뒤 같은 트리 3회 캡처는 **0.000%(차이 0픽셀)** 로 재현됐습니다. 아래 수치는 모두 이 고정 절차로 다시 잰 값입니다.

### 4-2. 이전 기록에서 정정한 것

| 이전 기록 | 실제 | 원인 |
|---|---|---|
| "index 0.560%(본문 0.033%) — 헤더 영역(캐시 버전·배지)만 다르고 본문은 동일" | **index 0.000%(0픽셀)** — 헤더도 본문도 차이 없음 | 이전 수치는 웹폰트 교체 타이밍 편차(측정 노이즈). 캐시 버전 문자열은 화면에 안 나오므로 애초에 픽셀 차이를 만들 수 없음 |
| "risk 390: 0.043%" · "jsa 390: 0.053%" | **둘 다 0.000%** | 같은 노이즈(446·516픽셀) |
| "risk·jsa는 rebase 전과 **픽셀 동일(0.000%)** — **완전 동일**", "서로 **간섭하지 않았습니다**" | "임계값 14/255 기준 **차이 픽셀 0개**"로 표기 | 캡처 편차를 0으로 단정하는 표현은 근거보다 셌음. 조건(임계값·영역)을 함께 적는 것으로 바꿈 |
| "edu 11.890%(390)" | **9.102%(390) / 7.594%(1440)** | 위 노이즈가 섞인 값. 아래 원인 설명 참고 |

### 4-3. 정정 수치 (`02578cc`, 임계값 14/255)

| 페이지 | vs 보완 전 `1993fd3` | vs rebase 전 `54ca39d` | (헤더 120px 제외) | vs `main` `19a4234` | (헤더 제외) | 문서 높이 (head / main) |
|---|---|---|---|---|---|---|
| index 1440 | **0.000%** | **0.000%** | 0.000% | 10.908% | 8.570% | 4060 / 4031 |
| edu 1440 | **0.000%** | 7.594% | 7.716% | 48.139% | 47.587% | 7621 / 7569 |
| risk 1440 | **0.000%** | **0.000%** | 0.000% | 20.283% | 14.709% | 1562 / 1514 |
| jsa 1440 | **0.000%** | **0.000%** | 0.000% | 18.714% | 14.872% | 1623 / 1535 |
| index 390 | **0.000%** | **0.000%** | 0.000% | 23.756% | 22.659% | 7346 / 7270 |
| edu 390 | **0.000%** | 9.102% | 9.159% | 8.920% | 8.444% | 19231 / 19145 |
| risk 390 | **0.000%** | **0.000%** | 0.000% | 17.776% | 14.701% | 2666 / 2593 |
| jsa 390 | **0.000%** | **0.000%** | 0.000% | 9.322% | 5.309% | 2498 / 2362 |

원본: [`pixel-summary.json`](pixel-summary.json)

### 4-4. 수치를 어떻게 읽어야 하나

- **이번 보완(vs `1993fd3`) = 8조합 전부 0.000%** — 터치 판은 투명하고 헤더 `position` 변경은 위치를 바꾸지 않으므로 **화면은 한 픽셀도 달라지지 않았습니다.** (터치 영역은 크기로만 확인 — 1절)
- **rebase 영향(vs `54ca39d`)**: `index`·`risk`·`jsa` **0.000%**. `edu` 만 7.594%(1440)·9.102%(390) 차이 →
  PR #7이 교체·보정한 **현장 사진 카드**와 그 **캡션** 자리입니다. diff 이미지의 빨간 영역이 1440에서 **높이 220px 블록 7개**(3열 카드 행) + **10~14px 캡션 줄**, 390에서 **200px 블록 10개**(1열)에 모여 있고, 문서 높이는 두 트리 모두 7621px·19231px 로 **같습니다**(레이아웃 밀림 없음).
  → [`diff_rebased_vs_prerebase_edu_1440.png`](diff_rebased_vs_prerebase_edu_1440.png) · [`diff_rebased_vs_prerebase_edu_390.png`](diff_rebased_vs_prerebase_edu_390.png) (용량 때문에 60%/50% 축소 저장)
- **vs `main`(9~48%)**: 디자인 1단계 공통 셸(헤더·내비·카드·푸터·타이포) 적용에 따른 **의도된 변화**이며, 문서 높이 자체가 다릅니다(main 이 더 짧음). 그래서 겹치는 위쪽 영역만 비교한 값이고, "회귀"로 읽을 수치가 아닙니다. `edu` 390이 8.920% 로 1440(48%)보다 작은 것도 이 때문입니다(모바일은 카드가 1열로 쌓여 셸 차이가 적음).
  → [`diff_rebased_vs_main_index_1440.png`](diff_rebased_vs_main_index_1440.png) · [`diff_rebased_vs_main_risk_1440.png`](diff_rebased_vs_main_risk_1440.png)

---

## 5. 백업 지점 · 현재 Production 배포 ID · 롤백 (지시 4)

| 항목 | 값 |
|---|---|
| 병합 직전 기준선(백업 지점) | `main` **`19a4234`** (PR #7 병합) |
| 백업 브랜치 | **`backup/pre-pr8-19a4234` → `19a4234`** — 로컬 생성 + **원격 푸시 완료**(`git ls-remote --heads origin backup/pre-pr8-19a4234` 로 `19a42343049c3b9b1b866e73ff3cf31ba608db31 refs/heads/backup/pre-pr8-19a4234` 확인) |
| 병합 방식(고정) | **`gh pr merge 8 --merge`** — 일반 **merge commit** 생성. `--squash`·`--rebase` **금지** |
| 현재 Production 배포 ID | **`AhFa1HB2mbU9LA2BH1HYqRKaPoJU`** — <https://vercel.com/hse-hub1/hse-hub/AhFa1HB2mbU9LA2BH1HYqRKaPoJU> |
| 롤백 방법(Vercel) | 그 배포 화면에서 **Instant Rollback**(또는 Promote to Production) → 확인. 도메인이 즉시 그 배포로 되돌아가고 코드는 그대로 |
| 롤백 방법(git) | `git revert -m 1 <merge_commit>` → PR → `main` 병합 → 자동 재배포 |
| 병합-롤백 정합 | `--merge` 로 만든 **병합 커밋의 첫 번째 부모가 `main`** 이므로 `-m 1` 이 정확히 그 병합을 되돌린다. squash·rebase 는 병합 커밋이 없어 `-m 1` 이 성립하지 않는다 |
| DB 롤백 | **불필요** — 이 PR 은 `api/`·`supabase/` 변경이 없고 정적 파일·`data/*.json` 만 바꿈 |

자세한 절차·확인 항목·주의사항은 [`docs/rollback-pr8.md`](../../docs/rollback-pr8.md) 에 있습니다.

---

## 6. 한계 (정직하게)

- Vercel Preview(`hse-hub-git-feat-design-stage1-shell-hse-hub1.vercel.app`)는 **Deployment Protection(SSO)** 이 걸려 있어 외부에서 직접 열 수 없습니다. 이 문서의 실측은 **커밋 `02578cc` 와 같은 트리를 로컬에서** 잰 것이며, 라이브 응답·서버리스 함수(`/api/*`)·Supabase 인증이 얽힌 동작은 여기서 검증하지 않았습니다(그 404 1건이 그 흔적입니다).
- iOS Safari 실기기 터치 감도, 테슬라 브라우저 렌더링은 이 환경에서 확인할 수 없습니다. Chromium 기준입니다.
- `#boardDetailModal`(글 상세)·`#jsaModal`(JSA 미리보기)은 Supabase 글/JSA 문서 데이터가 있어야 열리므로, 모달을 **직접 표시(synthetic)** 해서 닫기 버튼 기하만 쟀습니다. 제목에는 **장문(줄바꿈·truncate 최악 조건)** 을 넣어 겹침을 확인했습니다. 나머지 7개는 실제 열림 흐름으로 측정했습니다(2-4 표).
- `.hb-tap` 은 **≤900px 또는 거친 포인터**에서만 커지므로, 마우스 PC(901·1440)의 닫기 버튼은 종전 32×32 그대로입니다(WCAG 2.5.8 AA 24×24 는 충족). 실기기 태블릿 가로(1024+)는 거친 포인터라 판이 적용됩니다.
- 320px 에서 카탈로그의 수강 규칙 버튼은 첫 화면 아래(y≈566)에 있어 스크롤이 필요합니다(가로 넘침과는 무관).

## 7. 재현

```bash
# 0) 트리 3~4개를 각각 체크아웃(worktree 권장) 후
TREE=/path/to/feat/design-stage1-shell

# 해상도·메뉴/모달 매트릭스 (36케이스 + 54상태)
python3 tools/qa_matrix.py --out ./out --trees head=$TREE

# 터치 영역(보이는 박스 vs 실제 터치 판)
python3 tools/tap_targets.py $TREE ./out-tap

# 픽셀 캡처/비교
python3 tools/pixel_capture.py --trees head=$TREE,main=/path/to/main --vp 1440x900 --out ./pix
python3 tools/pixel_compare.py          # 경로는 스크립트 상단 상수

# 접근성(본문 바로가기·aria-current)
python3 tools/a11y_check.py $TREE ./a11y.json

# 모달/플레이어 닫기 44×44·겹침·닫힘 (뷰포트 2개씩 나눠 실행해 합칩니다)
python3 tools/modal_close_tap.py $TREE ./out-mc 320x568,360x640
python3 tools/modal_close_tap.py $TREE ./out-mc 390x844,768x1024
#   → out-mc/modal-close-tap-*.json (요약) · out-mc/mc_*.png (헤더 크롭 전 원본)
```

Chromium 은 `playwright install chromium` 후, 폰트·공유 라이브러리가 없는 리눅스에서는 각각 `FONTCONFIG_FILE`·`LD_LIBRARY_PATH` 로 보완했습니다(이 환경: `LD_LIBRARY_PATH=/workspace/tmp/sys-root/usr/lib/x86_64-linux-gnu:/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu`, `FONTCONFIG_FILE=/workspace/tmp/fonts.conf`).
