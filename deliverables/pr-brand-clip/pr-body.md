## 무엇을 고치나

헤더 브랜드 이름 `K-HSE Insight Hub` 의 **`g` 아래 꼬리(descender)가 잘려** 보이던 것을 고칩니다. 네 화면(`index` · `jsa` · `edu` · `risk`) 전부 같은 증상이었고, 모바일에서도 같았습니다.

| | 이전 (`main`) | 이번 PR |
|---|---|---|
| `.uh-brand-text` 줄높이 | `1.15` | `1.35` |
| `.uh-brand-name` 아래 여백 | 없음 | `padding-bottom: 2px` |
| `.uh-brand-sub` 아래 여백 | 없음 | `padding-bottom: 1px` |
| 실측 잘린 잉크(4화면 × 5화면크기) | **20/20 케이스 잘림** (28~75px, 박스 아래 0.85~1.45px) | **0/20** (여유 1.89~2.25px) |

원인: `.uh-brand-name` 은 좁은 화면 말줄임(…)을 위해 `overflow: hidden` 을 걸고 있는데, 줄높이가 폰트의 실제 위·아래 여백(Noto Sans KR 900, 17px 기준 content area 25px)보다 작아(19.55px) 글자 잉크가 박스 아래로 2.45px 삐져나오고 그 부분이 잘렸습니다. 같은 이유로 부제(`보건·안전·환경 법규 브리핑 & 실무 도구`)가 이름에 거의 붙어 보였습니다.

## 파일

- `css/unified.css` — `.uh-brand-text { line-height: 1.35 }`, `.uh-brand-name { padding-bottom: 2px }`, `.uh-brand-sub { padding-bottom: 1px }`. 왜 이 값인지 주석으로 남김.
- `index.html` · `jsa.html` · `edu.html` · `risk.html` — `css/unified.css` 캐시 버스팅 `?v=20261216-mt1` → `?v=20261216-bc1`.
- `tests/brand_descender_check.py` — 새 실측 스크립트(로컬 정적 서버 + Playwright). 결과는 `deliverables/pr-brand-clip/<before|after>/metrics.json`.
- `deliverables/pr-brand-clip/` — 전/후 확대 스크린샷과 합성 이미지.

## 어떻게 쟀나 (잘림을 확정하는 방법)

DOM 수치(`clientHeight`/`scrollHeight`)만으로는 "글자 잉크가 잘렸다"를 확정할 수 없어서, **같은 자리를 두 번 찍어 비교**했습니다.

1. 요소를 그대로 찍는다(`overflow: hidden`) → A
2. 그 요소에만 `overflow: visible` 을 걸어 같은 자리를 다시 찍는다 → B (레이아웃은 그대로, 잘라내기만 사라짐)
3. A·B 의 다른 픽셀 수 = **잘려 나간 잉크**, 가장 아래 다른 행 = 박스 아래로 몇 px 내려갔는지

이 방식이라 "잘림 0px"이 곧 "잉크가 하나도 안 잘렸다"는 뜻이 됩니다. 보조로 캔버스 폰트 메트릭 기반 여유(px)도 함께 남겼습니다.

## 실측 (Playwright Chromium, `python3 tests/brand_descender_check.py --tag after`)

화면 크기 5종: 1440×900 · 1024×768 · 768×1024 · 390×844 · 320×640, 화면 4개 = **20 케이스**.

| 페이지:화면크기 | 이전 줄높이 | 이전 잘린 픽셀 | 이전 여유 | 이후 줄높이 | 이후 잘린 픽셀 | 이후 여유 |
|---|---|---|---|---|---|---|
| index / jsa / edu / risk · desktop 1440 | 19.55px | 64 | −2.45px | 22.95px | **0** | +1.94px |
| 〃 · laptop 1024 | 19.55px | 64 | −2.45px | 22.95px | **0** | +1.94px |
| 〃 · tablet 768 | 17.83px | 34 | −1.19px | 20.93px | **0** | +1.92px |
| 〃 · mobile 390 | 17.25px | 28 | −1.75px | 20.25px | **0** | +2.25px |
| 〃 · narrow 320 | 16.10px | 75 | −1.91px | 18.90px | **0** | +1.89px |

(여유 = 글자 잉크의 가장 아래 ~ 박스 아래 경계)

- `scrollHeight <= clientHeight` : 이전 20케이스 중 16케이스가 어긋남 → 이후 **20/20 통과**.
- 헤더 높이는 그대로: `.uh-bar` **66px(데스크톱) / 56px(모바일)** — 이전과 동일. 브랜드 블록 높이는 31.61 → 40.11px(데스크톱), 17.25 → 22.25px(모바일)로 늘었지만 66/56px 안에 들어갑니다.
- 좁은 화면 말줄임은 그대로 동작합니다(`overflow: hidden; text-overflow: ellipsis` 유지).

### 헤더·바닥글의 다른 말줄임 상자 전수 점검

같은 A/B 방식으로 `.uh-header` · `.hb-footer-brand` · `.el-brand` 안의 `overflow: hidden` 글자 상자를 전부(16개) 점검했습니다.

- 이전: **8개 잘림** — 전부 `.uh-brand-name` (화면 4개 × 데스크톱/모바일)
- 이후: **0개 잘림**

### 다른 CSS 파일의 브랜드 규칙 점검

| 규칙 | 파일 | 상태 |
|---|---|---|
| `.hb-brand-name` (`line-height: 1.25`, overflow hidden) | `components.css` | 이 클래스를 쓰는 HTML·JS가 **없음**(0건) — 화면에 안 나옴. 같은 증상은 현재 없으나, 되살릴 때를 위해 수정은 하지 않았습니다(요청 범위 최소화). |
| `.mx-brand .hb-brand-name` (`line-height: 1.2`) | `portal.css` | 요소 없음 — `index.html` 의 클릭 핸들러에서 문자열로만 참조. |
| `.el-brand` (강의 플레이어 헤더) | `edu-lecture.css` | `overflow: hidden` 없음 + 라틴 글자 없음 → 잘릴 여지 없음. |
| `.hb-footer-name` (바닥글 브랜드명) | `components.css` | `overflow: hidden` 없음 → 잘림 없음. |
| `.uh-role-text` (헤더 계정 배지) | `unified.css` | 전수 점검 대상에 포함 — 잘림 0. |

## 스크린샷

- 전/후 합성: `deliverables/pr-brand-clip/brand-before-after.png`
- 확대(데스크톱/모바일/320): `deliverables/pr-brand-clip/{before,after}/index-<view>-brand.png`
- 헤더 전체: `deliverables/pr-brand-clip/after/index-{desktop,mobile}-header.png` (4화면 모두)
- A/B 원본: `deliverables/pr-brand-clip/{before,after}/index-{desktop,mobile}-ink-{a,b}.png`

## 확인 부탁

- **Draft 입니다. `main` 병합·배포는 하지 않았습니다.**
- Preview에서 아이폰으로 헤더를 봐 주시고, 괜찮으면 알려 주세요. 병합은 그 뒤에 하겠습니다.
- 이 환경에서 Safari(WebKit) 엔진은 실행이 안 돼(libgstreamer 없음) Chromium으로만 실측했습니다. 여유가 1.89~2.25px 이고 줄높이 계산은 폰트 자체 메트릭에서 나오므로 Safari에서도 같게 나올 것으로 봅니다만, 아이폰 실기기 확인이 최종 확인입니다.
