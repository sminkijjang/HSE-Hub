# PR #8 병합 후 롤백 절차

디자인 1단계(공통 기반) PR #8 을 `main` 에 병합·Production 배포한 뒤 문제가 생겼을 때, **서비스를 먼저 정상화하고 원인은 나중에 보는** 순서로 정리했습니다.

## 0) 병합 방식 고정 — `gh pr merge 8 --merge` (일반 merge commit)

> **이 PR 은 반드시 `gh pr merge 8 --merge` 로 병합한다. `--squash`·`--rebase` 는 금지.**
>
> ```bash
> gh pr ready 8                   # Draft 해제(병합 승인 후에만)
> gh pr merge 8 --merge           # 일반 merge commit 생성 (브랜치는 지우지 않음)
> ```

- `--merge` 는 `main` 위에 **병합 커밋(merge commit)** 을 하나 만든다: 부모 2개 = `① main` + `② PR 브랜치 head`.
- 아래 2절의 `git revert -m 1 <merge_commit>` 은 **`-m 1` = 첫 번째 부모(main 쪽)를 기준으로 되돌린다**는 뜻이라, 병합 커밋이 있을 때만 성립한다. 즉 **병합 방식과 롤백 절차가 같은 전제(merge commit)를 쓴다.**
- **squash 병합 금지**: 커밋이 `main` 위 단일 커밋으로 눌러 담기고 **병합 커밋이 생기지 않아** `git revert -m 1` 이 "mainline parent 를 지정했는데 병합 커밋이 아니다"로 실패한다(되돌리려면 `git revert <squash_commit>` 로 절차를 바꿔야 한다).
- **rebase 병합 금지**: 커밋 해시가 전부 새로 쓰이고 병합 커밋이 없어, 이 문서·증거에 적힌 커밋 해시(`3487482` 등)와 대조가 끊기고 `-m 1` 도 성립하지 않는다.
- 병합 후 **병합 커밋 해시를 이 문서 2절 `<merge_commit>` 자리에 적어 둔다**(예: `git log --oneline --merges -1`).

## 기준선

| 항목 | 값 |
|---|---|
| 병합 직전 `main` | **`19a4234`** (PR #7 병합 지점) — 백업 지점 |
| 백업 브랜치 | **`backup/pre-pr8-19a4234` → `19a4234`** — 로컬·**원격에 실제 생성 완료**(2026-12-13, `git push origin backup/pre-pr8-19a4234`, `git ls-remote --heads origin backup/pre-pr8-19a4234` 로 `19a42343049c3b9b1b866e73ff3cf31ba608db31 refs/heads/backup/pre-pr8-19a4234` 확인) |
| 백업 브랜치 다시 만들기 | `git branch backup/pre-pr8-19a4234 19a4234` (이미 있으면 `git fetch origin backup/pre-pr8-19a4234`) |
| 현재 Production 배포(병합 전) | **`AhFa1HB2mbU9LA2BH1HYqRKaPoJU`** |
| 배포 화면 | <https://vercel.com/hse-hub1/hse-hub/AhFa1HB2mbU9LA2BH1HYqRKaPoJU> |
| 이 PR 이 바꾸는 범위 | `index.html`·`edu.html`·`risk.html`·`jsa.html`, `css/`, `js/`, `data/edu/*.json`, 문서 — **`api/`·`supabase/`(스키마·RLS·데이터) 변경 없음** |

DB 는 건드리지 않으므로 **데이터 롤백은 필요 없습니다.** 되돌릴 것은 "지금 Production 에 떠 있는 정적 파일"뿐입니다.

## 1) 즉시 되돌리기 — Vercel Instant Rollback (권장, 수십 초)

1. Vercel → 프로젝트 **`hse-hub`** → **Deployments**.
2. 배포 **`AhFa1HB2mbU9LA2BH1HYqRKaPoJU`** 를 찾는다(`main` @ `19a4234` 시점의 Production 배포).
3. 그 행의 **⋯ → Instant Rollback** (화면에 따라 **Promote to Production**) → 확인.
4. `https://hse-hub-mu.vercel.app` 이 즉시 그 배포로 서비스된다. **Git 코드는 그대로**이므로 다음 `main` 푸시 때 다시 새 코드가 올라갈 수 있다 → 원인 분석 뒤 2)를 반드시 함께 한다.

## 2) 코드 되돌리기 — `git revert -m 1`

```bash
# 병합 커밋 확인 (PR #8 의 merge commit — 0절의 --merge 로 만들어진 커밋)
git switch main && git pull
git log --oneline --merges -5
#   → 부모가 2개인지 확인: git cat-file -p <merge_commit> | head -3   (부모1=main, 부모2=PR head)

# 병합 커밋 되돌리기 (-m 1 = 첫 번째 부모(main) 쪽을 기준으로)
git switch -c rollback/pr8-revert
git revert -m 1 <merge_commit>
git push -u origin rollback/pr8-revert
gh pr create --base main --head rollback/pr8-revert \
  --title "revert: PR #8 디자인 1단계 롤백" --body "긴급 롤백 — 원인: …"
```

- PR 을 `main` 에 병합하면 Vercel 이 자동으로 Production 을 다시 배포한다(이때 1)의 Instant Rollback 은 해제된다).
- 브랜치를 남기고 싶지 않으면 `main` 에서 직접 revert 후 푸시해도 된다(보호 규칙이 있으면 PR 필요).
- **주의**: `git reset --hard` 로 `main` 을 되돌리지 않는다. 공개 저장소 이력이 갈라지고, Vercel·다른 기기가 꼬인다.
- **주의**: 이 절차는 0절의 **`--merge`(병합 커밋)** 로 병합했을 때만 그대로 맞는다. squash·rebase 로 병합했다면 `-m 1` 을 쓰지 않는다(되돌릴 병합 커밋이 없다) — 그 경우 squash 커밋을 `git revert <commit>` 한다.

## 3) 부분 되돌리기 (전체 롤백 없이 한 파일만)

```bash
git checkout 19a4234 -- css/components.css     # 예: 이번 터치 영역 보완만 취소
git commit -m "revert(design): 터치 영역 보완만 되돌림"
```

## 4) 롤백 후 확인 (5분 점검)

| 항목 | 기대값 |
|---|---|
| 4페이지 응답 | `index.html`·`edu.html`·`risk.html`·`jsa.html` 모두 **200** |
| 가로 넘침 | 320·390·1440 에서 **0px** |
| 콘솔 | JS 예외 **0** (`/api/live-news` 등 서버리스는 라이브에서 정상 응답) |
| 게시판·첨부 | 공개 읽기 정상, 첨부 업로드 차단(핫픽스 유지) |
| `api/ai-health` | 키 없이 **401**, 키 있으면 200 |
| 로그인 | 카카오·Gmail·회사 메일 3계정 `👑 최고관리자` 배지 |

## 5) 롤백 판단 기준 (이번 PR 기준)

- 4페이지 중 하나라도 **가로 넘침 > 0** 이 320~1440px 에서 재현되거나, **JS 예외**가 나 화면이 멈추면 → 1) 즉시, 이어서 2).
- 터치·여백 같은 **시각 품질 문제**는 전체 롤백 대상이 아니다 → 해당 커밋만 3)으로 되돌리거나 후속 PR 로 고친다.
- 데이터·권한 문제가 보이면 이 PR 이 원인이 아니다(`api/`·`supabase/` 무변경) → 별도 점검.
