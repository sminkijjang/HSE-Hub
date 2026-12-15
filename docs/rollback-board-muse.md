# 롤백 — 커뮤니티 게시판 muse 시안 적용

이 PR은 **화면(마크업·CSS)만** 바꾼다. 데이터·권한·함수 이름은 그대로라 되돌리기도 파일 3개만 되돌리면 된다.

## 1. 병합 전 (Draft PR 상태)

브랜치를 지우면 끝. `main`은 영향받지 않는다.

```bash
git push origin --delete feat/board-muse-design
```

## 2. 병합 후 (Production에 올라간 뒤)

```bash
git checkout main && git pull
git revert <merge_commit_sha>     # 또는 아래 파일만 되돌린다
```

### 파일만 되돌릴 때

```bash
git checkout <직전_정상_커밋> -- board.js index.html
git rm css/board-muse.css
# index.html 의 <link rel="stylesheet" href="css/board-muse.css…"> 한 줄도 함께 사라진다(checkout 으로 복원되므로 자동)
```

되돌린 뒤 `index.html`의 `board.js?v=` 값을 한 단계 올려 브라우저 캐시를 끊는다.

## 3. 확인

```bash
python3 tests/board_nickname_test.py     # 94/94 (권한·닉네임·사진)
python3 tests/board_muse_shots.py        # 새 디자인 실측(되돌리면 이 테스트는 실패하는 것이 정상)
```

- 되돌린 화면에서 `#board` 목록·글 상세·글쓰기 모달이 열리고, 게스트 자유게시판 비밀번호 칸과 회원 사진 첨부가 그대로인지 눈으로 확인한다.

## 4. 손대지 않은 것 (롤백해도 변하지 않음)

- Supabase 테이블·뷰·RPC·Storage 정책, 데이터
- `js/auth.js` 로그인 방식
- 게시글·댓글 내용
