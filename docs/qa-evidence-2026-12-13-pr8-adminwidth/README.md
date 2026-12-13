# PR #8 — 관리자 설정 모달 오른쪽 잘림 수정 · 2026-12-13

**대상: `feat/design-stage1-shell` (Draft PR #8) · 수정 전 HEAD `9aa36a4` → 이번 커밋**
비교 기준선: 같은 브랜치 `9aa36a4` (`git archive` 로 뽑은 정적 트리).
측정: Linux · Python 3.12 · Playwright · Chromium headless 159 · 각 트리를 `python3 -m http.server` 로 띄운 **로컬 정적 서버**(Vercel Preview 는 Vercel Authentication 으로 보호되어 로컬로 측정) · `device_scale_factor 2`.
로그인은 실제 로그인 대신 공개 API `HBShell.setRole('super_admin','테스트')` 로 그리고, 모달은 잠금 화면을 건너뛰어 편집 화면을 직접 연다(배치만 보는 검사). 회원 목록은 Supabase 응답 대신 **합성 표본 8명**(`admin_width.py` 의 `FAKE_MEMBERS`, 이름·이메일 모두 가상 값 · 모든 도메인 `example.com` · 가장 긴 이메일 40자)을 `HB.rpc` 로 주입해 실제 렌더 코드(`membersHtml`)로 그렸다.

재현:

```bash
python3 tools/admin_width.py probe  --tree <트리> --out <출력 폴더>          # 원인 전수 검사
python3 tools/admin_width.py verify --tree <트리> --out <출력 폴더> --label new
python3 tools/admin_width.py verify --tree <트리> --out <출력 폴더> --label new --block-fonts   # 폰트 CDN 차단(시스템 폰트) 조건
python3 tools/admin_width.py shots  --tree <트리> --out <스크린샷 폴더>
python3 tools/compose.py before.png after.png compare.png
```

수치 원본: [`verify-before-chromium.json`](verify-before-chromium.json) · [`verify-new-chromium.json`](verify-new-chromium.json) · [`verify-new-chromium-nofonts.json`](verify-new-chromium-nofonts.json) · [`pixel-summary.json`](pixel-summary.json)

> **개인정보 정리(2026-12-13)**: 회원 탭 스크린샷(`before/after/modal_members_*`, `after/members_scroll_*`, `compare_admin_members_*`)은 회원 이름·이메일을 모두 `example.com` 더미 값으로 바꿔 다시 촬영했습니다. 수치(`verify-*.json`·`pixel-summary.json`)와 픽셀 배치는 종전과 같습니다.

---

## 1. 원인 — 어디가 얼마나 나갔나 (실측)

모달 카드의 오른쪽 경계(`card.right`)와 뷰포트 폭을 기준으로 **카드 안 모든 자손 요소**를 훑었다. 결과는 두 곳이었고, 각각 다른 종류의 잘림이었다.

| # | 대상 | 수정 전 실측 | 화면에서 보이는 모습 |
|---|---|---|---|
| 1 | **탭 줄** (모든 탭 공통) | 탭 5개 합계가 카드보다 넓어 `tab-scroll` 이 가로 스크롤 상태: **320px +170px / 360 +130 / 375 +115 / 390 +100 / 480 +10** (1440 = 0). 마지막 「👥 회원·등급 관리」 탭이 카드 오른쪽에서 **157px / 117 / 102 / 87** 잘림 | 움직이지 않는 iPhone Safari 에서는 가로 스크롤 막대가 그려지지 않아 **마지막 탭이 잘린 채로 굳어 보임** |
| 2 | **👥 회원·등급 관리 탭의 회원 표** | 회원이 있으면 `table` 폭이 **486px 고정**인데 표 칸은 **294 / 334 / 349 / 364px** → **+208 / +168 / +153 / +138px** 초과. 표 래퍼가 `overflow-x-auto` 라 밀면 보이지만 iPhone 에선 막대가 없음 | 오른쪽 **「등급」 select 와 행별 「저장」 버튼 열 전체가 모달 밖** — 회원 0명일 때는 표가 짧아 드러나지 않았다(첫 iPhone 제보 때 이 상태였을 가능성) |

나머지 본문 요소(입력칸·세그먼트 버튼·안내문·체크박스 행)는 320px 에서도 넘침 0이었고, 모달 카드는 좌우 **12px 여백**으로 화면 안에 들어와 있었다(카드 폭 296/336/366/768px). 저장 버튼도 종전 수정대로 화면 안(`saveInViewport=true`, `hitTest=true`)이었다. 즉 제보된 "오른쪽 잘림"은 **카드 폭이 아니라 카드 안 두 곳(탭 줄·회원 표)** 이었다.

증거: [`compare_admin_members_390.png`](compare_admin_members_390.png)(좌: 탭·등급/저장 열 잘림 → 우: 모두 보임) · [`before/modal_members_390x844.png`](before/modal_members_390x844.png)

---

## 2. 무엇을 바꿨나

| 파일 | 바꾼 것 |
|---|---|
| `css/components.css` | ① 카드에 `width:min(100%, calc(100vw - 24px))` · `max-width:min(48rem, calc(100vw - 24px))` · `box-sizing:border-box` — 어떤 자식이 넓어져도 카드가 화면 밖으로 커지지 않는다. ② `#adminModal{overflow-x:hidden}` · `#adminBody{overflow-x:hidden}` — 본문이 좌우로 넘치지 않는다. ③ **<640px 전용 블록**(아래) |
| `admin.js` | 회원 표 래퍼에 `admin-members` 클래스 추가(모바일 카드 레이아웃 훅). 마크업·동작·데이터 경로는 그대로 |
| `index.html`·`edu.html`·`risk.html`·`jsa.html` | CSS/JS 캐시 쿼리 `20261213-s6` → `s7` |

**<640px 규칙**

- 탭 줄: `flex-wrap:wrap` + `overflow-x:visible` → 탭이 **줄바꿈**한다(320px 2줄, 390px 2줄). 탭 폭은 `flex:0 0 auto`(찌그러져 글자가 잘리지 않게) · `white-space:nowrap` · 활성 탭의 `border-b-white` 를 `#e2e8f0` 로 바꿔 줄바꿈 상태에서도 테두리가 끊겨 보이지 않게.
- 회원 목록: 표 → **세로 카드**(`tr` 을 grid 로):
  `"who who"`(이름·배지·이메일) / `"prov date"`(로그인·가입일) / `"role act"`(등급 select · 저장 버튼). 이메일의 `max-w-[220px]` 제한은 모바일에서 해제(칸 폭에 맞춤), select 는 `width:100%`.
  행별 「저장」 버튼은 **48×36px**, 등급 select 는 **높이 36px** 로 키워 손가락으로 누르기 쉽게 했다(종전 42×26.5px).
- **≥640px(태블릿·PC)는 손대지 않았다** — 표·한 줄 탭 그대로(행별 저장 버튼도 42×26.5px 그대로).

새 Tailwind 유틸리티 클래스는 쓰지 않았다(전부 `components.css` 의 CSS). 따라서 `css/tailwind-built.css` 재빌드는 필요 없고, 실제로 변경하지 않았다(빌드 산출물 diff 0).

---

## 3. 실측 — 수정 전 → 후 (탭 5개 전부 × 12뷰포트)

`outside` = 카드/뷰포트 오른쪽 밖으로 나간 요소 수(최대 초과 px) · `clipIn` = 자기 `overflow-x:hidden|clip` 때문에 안쪽이 잘려 스크롤로도 못 보는 요소 · `scrollIn` = 안쪽 가로 스크롤(사용자가 밀어야 보임) · `tabOver` = 탭 줄 가로 스크롤 양 · `body` = `#adminBody` scrollWidth/clientWidth.

| 뷰포트 | 수정 전 (레이아웃 탭) | 수정 전 (회원 탭) | **수정 후 (두 탭 모두)** |
|---|---|---|---|
| 320×568 | outside 2 · **+157px** · tabOver 170 | outside 56 · **+208px** · tabOver 170 | **outside 0 · clipIn 0 · scrollIn 0 · tabOver 0** |
| 360×640 | outside 1 · +117 · tabOver 130 | outside 55 · +168 · tabOver 130 | **0 · 0 · 0 · 0** |
| 375×667 | outside 1 · +102 · tabOver 115 | outside 46 · +153 · tabOver 115 | **0 · 0 · 0 · 0** |
| 390×844 | outside 1 · +87 · tabOver 100 | outside 46 · +138 · tabOver 100 | **0 · 0 · 0 · 0** |
| 480×800 | 0 · tabOver 10 | outside 44 · +48 · tabOver 10 | **0 · 0 · 0 · 0** |
| 639·640·768·1024·1440·가로 844×390·가로 667×375 | 0 | 0 | **0 · 0 · 0 · 0** |

- `body scrollWidth == clientWidth` : 수정 후 12뷰포트 × 2탭 **전부 일치**(320: 294/294, 390: 364/364, 1440: 766/766).
- 카드: 좌우 여백 12px(320·360·390) / 336px(1440) 유지, 카드가 뷰포트 안(`cardInViewportX=true`) — **12뷰포트 전부**.
- **저장 버튼**: 12뷰포트 × 2탭 전부 `saveInViewport=true`, 본문을 끝까지 스크롤한 뒤 `elementFromPoint` 클릭 판정 **true**. 위치는 수정 전과 동일(320: y 504~538 · 390: 780~814 · 1440: 776~811).
- **회원 카드 조작 요소**: 화면에 보이는 행(320에서 3행·390에서 5행)의 등급 select·행별 저장 버튼 모두 `elementFromPoint` 로 **가려짐 없이 눌림**(`hit=true`), 오른쪽 초과 0px.
- 나머지 3탭(메뉴(탭)/콘텐츠·티커/AI 에이전트)도 320·360·390·1440 에서 **넘침 0**(메뉴 8행·콘텐츠 55행 데이터 기준).
- **폰트 CDN 차단(시스템 한글 폰트로 그리는 iOS 조건)**: 12뷰포트 × 2탭 모두 **0** — 글자가 조금 넓어져도 탭이 줄바꿈으로 흡수되고 회원 카드는 폭을 넘지 않는다([`verify-new-chromium-nofonts.json`](verify-new-chromium-nofonts.json)).
- **적대적 데이터**: ① 회원 0명(“회원이 없습니다.” 한 줄) ② 이름 30자 + 이메일 60자 + 이름 없는 회원 — 320·390·1440 에서 모두 오른쪽 초과 0. 긴 이메일은 카드 안에서 **…** 로 줄어든다(의도된 말줄임).

### 3-1. 대가(레이아웃 높이)

| 뷰포트 | 탭 줄 높이 | 본문 높이 |
|---|---|---|
| 320×568 | 48px → **85px**(2줄) | 308 → **271px** |
| 390×844 | 48px → **85px**(2줄) | 584 → **547px** |

카드 전체 높이는 `100dvh-32px` 로 고정이라 **카드가 커지지 않고 본문이 37px 줄어든다**. 저장 버튼 위치·카드 위치는 그대로다.

증거: [`compare_admin_layout_390.png`](compare_admin_layout_390.png) · [`compare_admin_layout_320.png`](compare_admin_layout_320.png) · [`compare_admin_members_390.png`](compare_admin_members_390.png) · [`compare_admin_members_320.png`](compare_admin_members_320.png) · [`compare_admin_members_360.png`](compare_admin_members_360.png) · [`compare_admin_layout_1440.png`](compare_admin_layout_1440.png)(PC 동일) · [`after/`](after/)

---

## 4. 회귀 — 4페이지 픽셀 · PC 화면

full_page 스크린샷 비교(수정 전 트리 vs 수정 후 트리, 채널 최대차 >14/255 픽셀 비율):

| 화면 | 1440×900 | 390×844 |
|---|---|---|
| index | 0.003% (152px — **같은 트리를 두 번 찍어도 똑같이 152px** 나오는 D-Day 배지 서브픽셀 편차) | **0.000%** |
| edu | **0.000%** | **0.000%** |
| risk | **0.000%** | **0.000%** |
| jsa | **0.000%** | **0.000%** |

- 같은 트리 2회 캡처 편차(1440): index 152px · edu/risk/jsa 0px → index 의 0.003% 는 **렌더링 노이즈**이며 레이아웃 변화 아님(문서 높이 4,060px 동일, 나머지 3화면 0).
- 모달 자체의 PC 값도 완전히 동일: 카드 top 75.9 · 높이 748.3 · 폭 768 · 저장 버튼 y 776~811 · 탭 줄 가로 스크롤 0.
- edu 1440 캡처 1회차는 이미지 21장이 네트워크로 실패(깨진 이미지)해 29% 가 나왔고, **재캡처(정상 0장 깨짐)에서 0.000%** 로 확인했다.
- JS 예외 0건(검증 스크립트가 `pageerror` 수집).

---

## 5. 남은 확인(사람 손)

1. **실제 iPhone Safari** 육안 확인 — iOS 주소창·툴바 접힘에 따른 `100dvh`, 홈 인디케이터와 `env(safe-area-inset-bottom)` 은 로컬 Chromium 으로 완전히 같게 재현되지 않는다. 이번 수정은 폭 계산만 바꿨고 세로 규칙은 손대지 않았다.
2. **Vercel Preview** 는 Vercel Authentication 으로 보호되어 로그인 없이 열 수 없다(측정은 배포와 같은 트리를 로컬에서).
3. 실제 회원 데이터로 한 번 더 보는 것이 좋다 — 이번 측정은 합성 표본 8명(가장 긴 이메일 40자) 기준이다.
