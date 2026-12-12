# 재현 기록 — 수정 전/후 (iPhone 390×844, `cdn.jsdelivr.net` 차단)

같은 측정기(`cdn_block_qa.py nocdn`)를 **수정 전 HEAD `242b5c5`** 와 **수정 후**에 그대로 돌린 결과다.

```
# 수정 전 (기준 worktree: 242b5c5)
QA_ROOT=/workspace/tmp/pr8-base-242b5c5 QA_SUFFIX=-before QA_DL_TIMEOUT_MS=15000 \
  python3 tools/cdn_block_qa.py nocdn
# 수정 후
python3 tools/cdn_block_qa.py nocdn --shots
```

## 수정 전 — `verify-nocdn-before.json`

| 항목 | 값 |
| --- | --- |
| 게시판 오류 문구 | **있음** — `#boardList` = "인증 라이브러리를 불러오지 못했습니다. 새로고침해 주세요." |
| `typeof window.supabase` | `undefined` |
| 교안 PPT 오류 문구 | **있음** — "PPT 생성 도구를 불러오지 못했습니다…" (`ptt_error_text: true`) |
| `.pptx` 다운로드 | **없음** (`download_timeout: true`) |
| 라이브러리 요청 | `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js`, `https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js` → **둘 다 실패** |

## 수정 후 — `verify-nocdn.json`

| 항목 | 값 |
| --- | --- |
| 게시판 오류 문구 | **없음** (`auth_error_text: false`) |
| 게시판 목록 | 렌더됨 — "HSE 아카이브 포털 소통·Q&A 게시판 오픈 안내 / HSE-Hub 운영팀" |
| `typeof window.supabase` | `object` |
| 교안 PPT | "전체 교안 PPT" 클릭 → `HSE-Hub_1차 기업진단·지도_전체교안.pptx` **3,180,794 B · 49장 · PK\x03\x04** |
| 라이브러리 요청 | `js/lib-loader.js`, `vendor/supabase-js/supabase-2.120.0.min.js`, `vendor/pptxgenjs/pptxgen.bundle-3.12.0.js` → **CDN 요청 0건** |
| 콘솔 오류 | 로컬 정적 서버에 서버리스 함수가 없어 `/api/live-news` 만 404(운영·Preview 에서는 Vercel 함수가 응답) |

## 폴백 체인 실증 — `verify-nolocal.json` (로컬 사본만 차단)

```
supabase.source = https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.min.js  (305ms)
  attempts: [vendor/… (error, 98ms), jsdelivr (ok, 207ms)]
pptx.source     = https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js  (153ms)
  attempts: [vendor/… (error, 33ms), jsdelivr (ok, 120ms)]
```

## 최악 조건 — `verify-offline.json` (localhost 외 전부 차단)

- 인증 라이브러리 오류 **0**, PptxGenJS **로컬에서 로드**, `.pptx` 49장 다운로드 성공.
- 백엔드(Supabase API)까지 막히므로 게시글 목록 자체는 받을 수 없다(라이브러리 문제가 아니라 네트워크 문제).
