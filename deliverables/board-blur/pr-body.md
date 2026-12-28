Draft PR — 게시판 사진 올릴 때 **사람 얼굴 자동 가림(블러)** + **미리보기/수동 가림 편집기**, 그리고 글·댓글 **광고·스팸 1차 차단**. `main` 병합은 하지 않습니다(검토·실기기 확인용).

## 1. 사진 — 고르면 가리고, 확인한 뒤 올린다

| 단계 | 동작 |
|---|---|
| ① 사진 선택 | 형식·5MB·5장 제한(예전 그대로) |
| ② 자동 가림 | 긴 변 1600px 캔버스 → **YuNet 얼굴 검출**(JSA `js/jsa-redact.js` 엔진 재사용, AI 토큰 0 · 외부 요청 0) → 사람 영역 모자이크 |
| ③ 확인·보정 | 미리보기 카드 「자동 가림 N곳」 + **「가림 편집」**(네모 / 브러시 / 지우개 / 초기화) — 회사 마크·명찰·번호판·개인정보 글자 |
| ④ 첨부 | **「가린 사진 N장 첨부」**를 눌러야 Storage 업로드. 올라가는 바이트 = 가려진 JPEG 그대로 |

- **원본 미전송**: 가림 전 `File` 은 보관하지 않고, ②③에서 만든 캔버스 JPEG 만 업로드합니다. 캔버스 재인코딩 JPEG 는 일반적으로 EXIF(촬영 위치·기기) 메타데이터를 싣지 않지만, 기기·브라우저별 잔존 메타데이터는 별도 검증하지 않았고 제거를 보장하지 않습니다.
- **가림 엔진을 못 불러오거나 자동 가림이 오류·미검증으로 끝나면 사진을 올리지 않고 안내**합니다(fail-closed, 「자동 가림 실패」 표시 · 성공 토스트 없음 · 「다시 가림」 성공 전 업로드 차단).
- **응답 완료 계약**: `autoMaskCanvas(cv, {force:true})` 응답이 명시적 스키마(문자·불리언·정수, `count`=`regions.length`, `faces`=얼굴 영역 수)를 만족하고 `error` 없이 완료 엔진(`yunet-worker`/`yunet-main`, 또는 설정 꺼짐 상태의 `off`+`engineOff`)으로 끝났을 때만 `verified === true` 로 통과합니다. `photoFailed()` 는 `verified !== true`(누락·미지·비정상 포함)를 모두 실패로 봅니다.
- **의도된 OCR 꺼짐 vs 실제 OCR 실패**: `index.html` 에는 글자 판독 스크립트가 없어 `text_off`(또는 설정 꺼짐으로 미실행)가 정상입니다. 의도된 꺼짐은 실패가 아니지만 수동 확인 안내를 남기고(`ocrOff`), 실제 OCR 오류·`textUnverified`/`unverified` 는 실패로 차단합니다.
- 얼굴을 못 찾은 정상 감지(0곳)는 실패가 아니므로 「자동 감지 0곳 · 직접 확인」으로 표시하고 카드·첨부 바·토스트에 **글자·번호판·로고 등 잔여 개인정보를 직접 살피라는 수동 확인 안내**를 띄웁니다(오탐 0 우선).
- JSA 화면에서 「사람 자동 가리기」를 꺼 두어도 게시판 사진은 **항상** 자동으로 가립니다(`{force:true}`, 설정 공유로 생기는 구멍 방지). 이때 엔진은 `faceEngine()` 이 `off` 를 보고하지만 `error` 없이 스키마가 맞으면 완료(`engineOff`)로 구분합니다.
- **자동 가림 범위**: 사람 얼굴만 자동 대상입니다. 글자·번호판·로고·회사 마크·명찰은 「가림 편집」으로 수동 확인·가림, **EXIF 등 메타데이터 제거는 보장하지 않습니다**.
- **여러 장 섞어 고른 경우(mixed photo)**: 자동 가림에 성공한 사진만 업로드되고 실패 사진은 확인 대기에 보류(업로드 0건)되며, 실패 사진이 남으면 글 등록도 막힙니다.
- 편집기는 JSA 와 같은 공용 도구를 쓰되 게시판에서는 **틸 한 색(`bd-tone`)·이모지 없음**으로 열립니다.

### 기존 보안 기준 — 한 줄도 약화하지 않음
- `canWrite()`(member·admin·super_admin)만 사진 첨부. 게스트·승인 대기·정지·권한 확인 중·확인 실패는 선택 자체가 잠김(`photoBlockMsg()` 그대로).
- 5장·5MB, `board-images` MIME 제한·RLS·SECURITY DEFINER INSERT 정책, `posts/YYYY-MM-DD/<uuid>.<ext>` 경로 그대로.
- 업로드는 여전히 `board-images` 버킷, content type 은 실제 바이트(JPEG) 기준.

## 2. 글·댓글 — 등록 직전 광고·스팸 1차 차단 (규칙 기반, 비용 0)

`submitPost()` · `submitComment()` 가 서버 요청 **전에** 제목+내용을 검사합니다. 막히면 등록 요청 0건 + 안내 상자.

- 도박·카지노(`gambling`) · 성인·불법 광고(`adult`) · 불법 대출(`loan`) · 오픈채팅/텔레그램 유도(`channel`) · 수익·투자 보장(`promo`) · 상업 홍보(`commercial`)
- 단축 URL(`short-url`) · 링크 3개 이상/허용 밖 링크 2개 이상(`many-links`) · 같은 링크 반복(`same-link`) · 같은 글자 10회 이상 반복(`flood`)
- **허용**: `.go.kr` `.or.kr` `.ac.kr` `.re.kr` `.mil.kr`, `khsehub.com`, `kosis.kr`, `pubchem…`, `who.int`, `ilo.org`, `osha.gov`, `news.naver.com` 등 → **법령(law.go.kr)·공단(kosha.or.kr) 링크가 있는 정상 HSE 글은 통과**
- HSE 문맥 오탐 방지: "성인 남성 3명", "도박중독 예방 교육" 같은 표현은 잡지 않도록 문구를 좁혔습니다.
- 안내 문구: "광고성·홍보성 문구나 링크가 포함된 글은 등록할 수 없습니다." + 감지된 패턴 표시 + 법령·공단 링크는 그대로 쓰실 수 있다는 한 줄.

> 2차(관리자 검토·무관 글 숨김·신고)는 이 PR 범위가 아닙니다. 1차는 **등록 자체를 막는** 단계입니다.

## 3. 실측 (Playwright · 픽스처로 Supabase 가로챔 · 운영 DB 미사용)

| 테스트 | 항목 | 결과 |
|---|---|---|
| `python3 tests/board_blur_spam_test.py` | 가림·스팸·화면 + fail-closed·응답 완료 계약 회귀 (98항목) | **98/98 통과** |
| `python3 tests/board_nickname_test.py` | 96 | **96/96 통과**(새 확인 단계 반영) |
| `python3 tests/board_muse_shots.py` | 29 | **29/29 통과** |
| `node tests/jsa-redaction.test.mjs` | 66 | **66/66 통과**(공용 가림 엔진 회귀) |

`board_blur_spam_test.py` 가 보는 것:
- 두 얼굴 영역이 원본 대비 실제로 바뀜(픽셀 0.247 / 0.205, 모자이크 블록 55·56px), **배경 변화 0**(과잉 가림 아님)
- 가린 사진 첨부 **전 Storage 요청 0건**, 첨부 후 올라간 JPEG 의 sha256 = 미리보기 바이트와 **동일**
- 편집기에서 네모·브러시로 덧가린 뒤 저장 → 2번째 업로드 바이트가 손본 픽셀과 동일
- 스팸 글·댓글 → 서버 요청 0건 + 안내 표시, 정상 글(law.go.kr·kosha.or.kr) → 등록 요청 발생
- 스팸 규칙 표 15건(차단 10 · 통과 5) 기대 일치, 게스트 사진 선택 잠김 유지
- PC 1440×900 · 모바일 390×844 가로 넘침 0px, 콘솔 오류 0건
- JSA 에서 「사람 자동 가리기」를 꺼 둔 브라우저에서도 게시판 사진은 자동 가림 + 첨부 동작

### 대표 스크린샷 (`deliverables/board-blur/shots/`)
- `pc-01-auto-blur-preview.png` — 사진 선택 직후: 자동 가림 2곳 + 「가림 편집」 + 「가린 사진 1장 첨부」
- `pc-03-editor.png` — 수동 가림 편집기(틸 톤·이모지 없음), 두 얼굴 모자이크 상태에서 덧가리기
- `pc-04-manual-edit-saved.png` — 손본 뒤 배지 「자동 가림 2곳 · 손봄」, 첨부된 썸네일
- `pc-05-spam-blocked.png` — 스팸 글 차단 안내(내용 칸 아래) + 등록 요청 없음
- `pc-06-comment-blocked.png` — 댓글 스팸 차단(댓글 폼 안내) · `pc-07-comment-ok.png` — 정상 댓글 통과
- `mobile-01-auto-blur-preview.png`, `mobile-02-editor.png`, `mobile-03-attached.png`
- 기계 판독 결과: `deliverables/board-blur/result.json`

## 4. 손댄 파일
- `board.js` — 가림 파이프라인(`preparePhoto`·`editPhoto`·`attachPhotos`·`renderImagePreview`), 스팸 규칙(`spamReason`·`spamBlock`), 등록 직전 검사
- `js/jsa-redact.js` — `openEditor({auto:false, regions})` 일 때 가린 곳 수를 먼저 채우고 표시(1줄 순서 수정, JSA 동작 무변경)
- `index.html` — 가림 스크립트 2개(face-model·jsa-redact), 가림 안내 문구, 스팸 안내 상자, 첨부 바 컨테이너, 캐시 버전
- `css/board-muse.css` — 가림 확인 카드·첨부 바·편집기 틸 톤(틸 한 색 유지)
- `tests/board_blur_spam_test.py`(신규), `tests/board_nickname_test.py`(새 확인 단계), `tests/README.md`, `docs/board-photo-blur.md`(신규)

## 5. 알려진 한계
- **자동 가림은 사람 얼굴만 대상** — 글자·번호판·로고·회사 로고·마크·명찰은 자동 인식 대상이 아님(「가림 편집」 수동 확인·가림 전제).
- 아주 작은 얼굴·마스크/헬멧·뒷모습·저조도는 자동 감지가 놓칠 수 있음 → 「가림 편집」으로 보정.
- EXIF 등 파일 메타데이터 제거는 보장하지 않음(캔버스 재인코딩 JPEG 는 일반적으로 싣지 않으나 기기·브라우저별 잔존은 미검증).
- 여러 장 중 실패 사진은 업로드하지 않고 확인 대기에 보류하며, 성공분만 먼저 올라간 뒤 폼을 버리면 성공분 객체가 고아로 남을 수 있음(수명주기 이슈).
- 1차 스팸 차단은 문구·링크 규칙 기반이라, 규칙에 없는 신종 광고는 통과할 수 있음(2차 관리자 검토에서 보완).
