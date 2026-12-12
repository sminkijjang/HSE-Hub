# PR #8 병합 후 롤백 절차

디자인 1단계(공통 기반) PR #8 을 `main` 에 병합·Production 배포한 뒤 문제가 생겼을 때, **서비스를 먼저 정상화하고 원인은 나중에 보는** 순서로 정리했습니다.
이 문서의 명령은 2026-12-13에 **격리 worktree에서 실제로 실행해 확인**했습니다(§2·§3 의 "확인" 표시).

## 0) 병합 방식 고정 — `gh pr merge 8 --merge` (일반 merge commit)

> **이 PR 은 반드시 `gh pr merge 8 --merge` 로 병합한다. `--squash`·`--rebase` 는 금지.**
>
> ```bash
> gh pr ready 8                   # Draft 해제(병합 승인 후에만)
> gh pr merge 8 --merge           # 일반 merge commit 생성 (브랜치는 지우지 않음)
> ```

- `--merge` 는 `main` 위에 **병합 커밋(merge commit)** 을 하나 만든다: 부모 2개 = `① main` + `② PR 브랜치 head`.
- 아래 2절의 `git revert -m 1 <merge_commit>` 은 **`-m 1` = 첫 번째 부모(main 쪽)를 기준으로 되돌린다**는 뜻이라, 병합 커밋이 있을 때만 성립한다.
- **squash 병합 금지**: 병합 커밋이 생기지 않아 `git revert -m 1` 이 "mainline parent 를 지정했는데 병합 커밋이 아니다"로 실패한다(그 경우 `git revert <squash_commit>` 로 절차를 바꾼다).
- **rebase 병합 금지**: 커밋 해시가 전부 새로 쓰여 이 문서·증거의 해시 대조가 끊기고 `-m 1` 도 성립하지 않는다.
- 병합 후 **병합 커밋 해시를 2절 `<merge_commit>` 자리에 적어 둔다**(`git log --oneline --merges -1`).

## 기준선

| 항목 | 값 |
|---|---|
| 병합 직전 `main` | **`19a4234`** (PR #7 병합 지점, `origin/main`) — 백업 지점 |
| 백업 브랜치 | **`backup/pre-pr8-19a4234`** — 원격에 존재 확인: `git ls-remote --heads origin backup/pre-pr8-19a4234` → `19a42343049c3b9b1b866e73ff3cf31ba608db31 refs/heads/backup/pre-pr8-19a4234` |
| 백업 브랜치가 없을 때 | `git fetch origin && git branch backup/pre-pr8-19a4234 19a4234` (이미 있으면 `git branch -f backup/pre-pr8-19a4234 19a4234`) |
| Production 배포 | Vercel → `hse-hub` → **Deployments** 에서 커밋이 `19a4234` 인 **Production** 배포를 고른다(2026-12-12 확인 시점의 Production 배포 ID: `AhFa1HB2mbU9LA2BH1HYqRKaPoJU`) |
| 이 PR 이 바꾸는 범위 | **코드·자산 22개 파일** — 아래 표. (나머지 변경은 `docs/` 증거) `api/`·`supabase/`(스키마·RLS·데이터) 변경 **없음** — `git diff --name-only origin/main...HEAD -- api supabase` → 출력 없음 |

```bash
# 병합 전에 무엇이 바뀌는지 한 번 더 확인
git diff --stat origin/main...feat/design-stage1-shell
git diff --name-only origin/main...feat/design-stage1-shell -- api supabase   # → 출력 없음(변경 없음)
```

| 구분 | 파일 |
|---|---|
| 수정 | `index.html` `edu.html` `risk.html` `jsa.html` `board.js` `js/edu.js` `js/risk.js` `js/jsa.js` `js/jsa-p45.js` |
| 신규 | `css/tokens.css` `css/components.css` `css/base.css` `css/tailwind-built.css` `css/tailwind.src.css` `js/shell.js` `js/lib-loader.js` `tailwind.config.js` |
| 신규(외부 라이브러리 사본) | `vendor/README.md` `vendor/supabase-js/{LICENSE,supabase-2.120.0.min.js}` `vendor/pptxgenjs/{LICENSE,pptxgen.bundle-3.12.0.js}` |
| 문서·증거 | `docs/` (qa-evidence, rollback, vendor-libs 등) |

DB 는 건드리지 않으므로 **데이터 롤백은 필요 없습니다.** 되돌릴 것은 "지금 Production 에 떠 있는 정적 파일"뿐입니다.

> **5차(2026-12-13) 추가 — Tailwind 정적 CSS**: `css/tailwind-built.css`(69 KB)를 4개 HTML 이 `<link>` 로 직접 읽는다. 이 파일이 배포에서 빠지면(404) **4개 화면의 Tailwind 서식이 전부 사라진다**(글자만 남는 화면). 서식을 바꾸려면 HTML/JS 의 클래스를 고친 뒤 `npx tailwindcss@3.4.17 -c tailwind.config.js -i css/tailwind.src.css -o css/tailwind-built.css` 로 **다시 빌드해 함께 커밋**한다.
(2026-12-13 정정: 이전 판에 적혀 있던 `data/edu/*.json` 은 이 PR의 변경 목록에 **없다**.)

## 1) 즉시 되돌리기 — Vercel Instant Rollback (권장, 수십 초)

1. Vercel → 프로젝트 **`hse-hub`** → **Deployments**.
2. 커밋이 **`19a4234`** 이고 환경이 **Production** 인 배포를 찾는다(목록에서 커밋 해시로 확인).
3. 그 행의 **⋯ → Instant Rollback** (화면에 따라 **Promote to Production**) → 확인.
4. `https://hse-hub-mu.vercel.app` 이 즉시 그 배포로 서비스된다. **Git 코드는 그대로**이므로 다음 `main` 푸시 때 다시 새 코드가 올라갈 수 있다 → 원인 분석 뒤 2)를 반드시 함께 한다.

## 2) 코드 되돌리기 — `git revert -m 1` (실행 확인)

```bash
git switch main && git pull
git log --oneline --merges -5
#   병합 커밋인지 확인: 부모가 2개여야 한다
git cat-file -p <merge_commit> | head -3      # parent 2줄, 첫 번째가 main(19a4234…)

git switch -c rollback/pr8-revert
git revert -m 1 <merge_commit>                # 편집기 없이: git revert -m 1 --no-edit <merge_commit>
git push -u origin rollback/pr8-revert
gh pr create --base main --head rollback/pr8-revert \
  --title "revert: PR #8 디자인 1단계 롤백" --body "긴급 롤백 — 원인: …"
```

- **확인(2026-12-13, 격리 worktree)**: `git merge --no-ff feat/design-stage1-shell` → 병합 커밋 부모 2개(`19a4234`, `7c2f25e`) → `git revert -m 1 --no-edit HEAD` 성공 → `git diff --stat 19a4234 HEAD` **출력 없음**(= 트리가 병합 전과 완전히 동일). `vendor/`·`css/`·`js/shell.js`·`js/lib-loader.js` 모두 사라진다.
- PR 을 `main` 에 병합하면 Vercel 이 자동으로 Production 을 다시 배포한다(이때 1)의 Instant Rollback 은 해제된다).
- 브랜치를 남기고 싶지 않으면 `main` 에서 직접 revert 후 푸시해도 된다(보호 규칙이 있으면 PR 필요).
- **주의**: `git reset --hard` 로 `main` 을 되돌리지 않는다. 공개 저장소 이력이 갈라지고, Vercel·다른 기기가 꼬인다.
- **주의**: 이 절차는 0절의 **`--merge`(병합 커밋)** 로 병합했을 때만 그대로 맞는다.

## 3) 부분 되돌리기 (전체 롤백 없이 한 커밋·한 파일만)

### (A) 커밋 하나만 되돌리기 — 권장

```bash
git switch -c rollback/pr8-touch main && git pull
git revert --no-edit 6cc8e90      # 예: 모달 닫기(✕) 터치 영역 44×44·긴 모달 헤더 수정 커밋
git push -u origin rollback/pr8-touch
```

- **확인(2026-12-13)**: 병합 후 `git revert --no-edit 6cc8e90` 실행 → `css/components.css`·`edu.html`·`index.html`·`jsa.html`·`risk.html` 5개 파일, 17줄 추가·23줄 삭제로 되돌아갔다.
- 되돌릴 커밋은 위 해시 대신 `git log --oneline origin/main..feat/design-stage1-shell` 로 골라도 된다(단, **병합 뒤**에는 PR 커밋이 `main` 이력에 들어와 있다).

### (B) 파일 하나를 병합 전(main) 판으로 되돌리기 — main에 **이미 있던** 파일만

```bash
git checkout 19a4234 -- index.html     # index.html 전체를 병합 전 판으로 (그 파일의 PR 변경 전부 취소)
git diff --cached --stat               # 무엇이 바뀌는지 확인
git commit -m "revert(index): index.html 만 병합 전 판으로"
```

- **주의(2026-12-13 정정)**: 이전 판에 예시로 적혀 있던 `git checkout 19a4234 -- css/components.css` 는 **실행되지 않는다**(`pathspec 'css/components.css' did not match any file(s) known to git`). `css/*`·`js/shell.js`·`js/lib-loader.js`·`vendor/*` 는 **이 PR에서 새로 추가된 파일**이라 `19a4234` 에 존재하지 않는다. 이 파일들을 없애려면 (A) 커밋 revert 를 쓰거나 `git rm -r css/components.css` 처럼 직접 지우고 커밋한다.
- `vendor/` 만 따로 지우면 `index.html` 등의 **로컬 사본 `<script src="vendor/…">` 가 404** 가 되고 로더가 CDN 폴백으로 동작한다(동작은 하지만 느려지고, CDN이 막힌 기기에서는 다시 실패한다). 파일 단위로 만질 때는 HTML 스크립트 태그·`js/lib-loader.js` 와 **함께** 본다.

## 4) 롤백 후 확인 (5분 점검)

| 항목 | 기대값 | 방법 |
|---|---|---|
| 4페이지 응답 | `index.html`·`edu.html`·`risk.html`·`jsa.html` 모두 **200** | `curl -o /dev/null -s -w '%{http_code}\n' https://hse-hub-mu.vercel.app/{index,edu,risk,jsa}.html` |
| 정적 CSS | `css/tailwind-built.css` **200**, `Content-Length` 69,053 | `curl -sI https://hse-hub-mu.vercel.app/css/tailwind-built.css?v=20261213-tw1` |
| 외부 스타일 CDN | 페이지가 `cdn.tailwindcss.com` 을 **요청하지 않음** | DevTools Network 에서 `tailwind` 검색 → 0건 |
| 가로 넘침 | 320·390·1440 에서 **0px** | `node`/Playwright 또는 화면 확인 |
| 콘솔 | JS 예외 **0** (`/api/live-news` 등 서버리스는 라이브에서 정상 응답) | DevTools Console |
| 게시판 | 공개 읽기 정상, 첨부 업로드 차단(핫픽스 유지) | 게시판 탭 |
| 교안 PPT | `edu.html` → 과정 → **전체 교안 PPT** → `.pptx` 다운로드 | 실제 클릭 |
| 로그인 배지 | 상단 배지가 `로그인` ↔ 로그인 후 등급 표시 | 헤더 배지 클릭 |
| `api/ai-health` | 키 없이 **401**, 키 있으면 200 | `curl -s -o /dev/null -w '%{http_code}\n' https://hse-hub-mu.vercel.app/api/ai-health` |
| 로그인 | 카카오·Gmail·회사 메일 3계정 `👑 최고관리자` 배지 | 로그인 후 배지 |

## 5) 롤백 판단 기준 (이번 PR 기준)

- 4페이지 중 하나라도 **가로 넘침 > 0** 이 320~1440px 에서 재현되거나, **JS 예외**가 나 화면이 멈추면 → 1) 즉시, 이어서 2).
- 게시판이 "인증 라이브러리를 불러오지 못했습니다" 또는 교안 PPT 버튼이 "PPT 생성 도구를 불러오지 못했습니다" 로 멈추면 → `vendor/` 사본과 `js/lib-loader.js` 가 실제로 배포됐는지 먼저 확인(`/vendor/supabase-js/supabase-2.120.0.min.js` 200). 배포 누락이면 롤백보다 재배포가 빠르다.
- 터치·여백 같은 **시각 품질 문제**는 전체 롤백 대상이 아니다 → 해당 커밋만 3)으로 되돌리거나 후속 PR 로 고친다.
- 데이터·권한 문제가 보이면 이 PR 이 원인이 아니다(`api/`·`supabase/` 무변경) → 별도 점검.
- 참고: `cdn.tailwindcss.com` 차단 시 화면이 붕괴하던 문제는 **PR #8 이전부터 있던 위험**이었고, **5차 보완에서 정적 CSS 로 해결**했다(`docs/qa-evidence-2026-12-13-pr8-cdn/report.md` §11). 이 해결만 되돌리면 4개 HTML 이 다시 CDN 스크립트를 쓰게 되고 차단 환경에서 화면이 무너진다 — 되돌릴 때는 4개 HTML·`css/tailwind-built.css`·`tailwind.config.js` 를 **함께** 본다.
