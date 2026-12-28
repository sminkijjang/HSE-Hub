# 게시판 사진 얼굴 자동 블러 · 수동 가림 + 광고·스팸 1차 차단 (2026-12-16)

`/index.html#board` 글쓰기에서 사진을 첨부할 때, **Storage 로 올라가기 직전에 브라우저 안에서**
사람 얼굴을 찾아 모자이크한다. 원본(가림 전) 사진은 서버로 가지 않는다.
글·댓글을 등록하기 직전에는 **규칙 기반 광고·스팸 차단**(토큰 0원)이 돈다.

---

## 1. 사진 — 고르면 바로 가리고, 확인한 뒤 올린다

| 단계 | 하는 일 | 파일 |
|---|---|---|
| ① 사진 선택 | 형식·5MB·5장 제한 검사(예전 그대로) | `board.js` `onImagesPicked()` |
| ② 자동 가림 | 긴 변 1600px 로 줄여 캔버스에 올리고 **YuNet 얼굴 검출**(JSA 와 같은 엔진) → 사람 영역 모자이크 | `board.js` `preparePhoto()` → `js/jsa-redact.js` `autoMaskCanvas()` |
| ③ 확인·보정 | 미리보기 카드에 「자동 가림 N곳」 표시 + 「가림 편집」(네모·브러시·지우개·초기화) | `board.js` `editPhoto()` / `js/jsa-redact.js` `openEditor()` |
| ④ 첨부 | 「가린 사진 N장 첨부」를 눌러야 업로드. 올라가는 바이트는 ②③에서 만든 가려진 JPEG 그대로 | `board.js` `attachPhotos()` → `uploadImage()` |

- **원본 미전송**: ②단계에서 캔버스 픽셀을 가린 뒤 그 결과만 `state.pending` 에 담고, ④에서 그 JPEG 를
  `board-images` 버킷에 올린다. 가림 전 `File` 객체는 어디에도 보관하지 않는다.
- **재인코딩과 메타데이터**: 캔버스에서 다시 인코딩한 JPEG 만 업로드하므로, 일반적으로 EXIF(촬영 위치·기기) 같은 파일 메타데이터는 전달되지 않는다. 다만 기기·브라우저별 잔존 메타데이터는 별도로 검증하지 않았고 제거를 보장하지 않는다 — 위치 정보 등이 걱정되면 기기에서 메타데이터를 지운 사본을 올려 주세요.
- **AI 토큰 0 · 외부 요청 0**: 감지는 저장소 안의 `assets/vendor/face/yunet-2026may.model`(약 210KB)만
  쓰고 Web Worker(`js/face-worker.js`)에서 돈다. CDN·WASM·외부 API 호출이 없다.
- **가림 편집기는 공용 도구 재사용**: JSA 화면과 같은 편집기(`#jredModal`)를 쓰되, 게시판에서 열면
  `bd-tone` 클래스로 **틸 한 색**으로 바뀌고 버튼의 장식 이모지를 걷어 낸다(게시판 디자인 규칙).
- **설정과 무관하게 항상 가림**: JSA 화면의 「사람 자동 가리기」를 꺼 두었어도 게시판 사진은
  `autoMaskCanvas(cv, {force:true})` 로 항상 사람을 찾는다(같은 localStorage 설정을 쓰므로 생길 수 있는 구멍을 막았다).
- **실패 시 안전(fail-closed)**: 자동 가림이 오류·미검증(unverified)으로 끝난 사진은
  (① 얼굴 감지 오류, ② 글자 판독 오류·미검증, ③ 자동 가림 처리 예외, ④ 응답 형식 불완전·누락·미지 상태)
  「자동 가림 실패」 카드로 표시하고 성공 토스트를 띄우지 않는다. 이 사진은 「가린 사진 첨부」·글 등록 대상에서
  빠지며, 카드의 「다시 가림」이 성공하거나 삭제하기 전에는 업로드할 수 없다.
  가림 엔진 스크립트를 못 불러온 경우도 사진을 올리지 않고 안내한다(원본이 그대로 올라가는 길을 만들지 않는다).
- **응답 완료 계약 (`board.js` `maskResultVerdict` / `photoFailed`)**: `autoMaskCanvas(cv, {force:true})` 응답은
  명시적 스키마를 모두 만족해야 한다 — `error`·`textError`·`textUnverified`·`unverified`·`engine`·`textEngine`
  (문자·불리언), `count`·`faces`(0 이상 정수), `regions`(배열, 길이 = `count`, 좌표 유효), `faces` = `kind:'face'` 영역 수.
  얼굴 감지는 `error` 없이 완료 엔진(`yunet-worker`/`yunet-main`)이어야 하며, 사용자가 JSA 「사람 자동 가리기」를
  꺼 둬 `faceEngine()` 이 `off` 를 보고해도 게시판은 `force:true` 로 실제 감지를 마쳤는지(`error` 없음 + 스키마 일치)를
  기준으로 통과시키고 `engineOff` 로 구분한다. `none`/`idle`/`yunet-loading`/미지 엔진은 미완료로 차단한다.
  사진 항목은 `verified === true` 일 때만 통과한다 — `photoFailed()` 는 `verified !== true`(누락·미지·비정상 포함)면
  모두 실패로 본다.
- **의도된 OCR 꺼짐 vs 실제 OCR 실패**: 이 화면(`index.html`)에는 글자 판독 스크립트가 없어 `textError:'text_off'`
  (또는 설정 꺼짐으로 `textEngine:''`)가 정상 응답이다. `text_off`/`ocr_off`/미실행은 실패가 아니지만 **수동 확인 안내**를
  남기고(`ocrOff`), 실제 OCR 오류(`ocr_*` 코드, 시간 초과)나 `textUnverified`/`unverified` 상태는 실패로 차단한다.
- **0곳 감지에도 수동 확인 안내**: 얼굴을 못 찾은 정상 감지(0곳)는 실패가 아니므로 「자동 감지 0곳 · 직접 확인」
  배지와 카드 하단 안내(`얼굴 0곳 — 글자·번호판·로고 등 개인정보가 없는지 직접 살펴보세요`), 첨부 바·성공 토스트에도
  같은 안내를 표시한다 — 오탐 0 우선.

### 자동 가림의 범위와 한계(수동 확인이 필요한 것)
- **자동 가림은 사람 얼굴만 대상**이다. 글자·번호판·로고·회사 마크·명찰은 자동 인식 대상이 아니다 →
  「가림 편집」의 네모·브러시로 직접 가린다. (그래서 ④ 확인 단계를 건너뛸 수 없게 두었다.)
- 아주 멀리 있는 작은 얼굴, 마스크·헬멧·뒷모습, 흑백/저조도 사진은 놓칠 수 있다.
- **EXIF 등 메타데이터**: 캔버스 재인코딩 JPEG 는 일반적으로 EXIF 를 싣지 않지만 기기·브라우저별 잔존 메타데이터는
  검증하지 않았고 **제거를 보장하지 않는다**. 걱정되면 메타데이터를 지운 사본을 올린다.
- **여러 장 섞어 고른 경우(mixed photo)**: 자동 가림에 성공한 사진만 첨부 버튼 대상에 들어가 업로드되고, 실패한
  사진은 「자동 가림 실패」로 확인 대기에 보류된다(업로드 0건). 실패 사진이 남아 있으면 글 등록도 막힌다.
  이미 성공분을 업로드한 뒤 작성 폼을 버리면 올라간 성공분 객체가 고아로 남을 수 있는데, 이는 실패 사진 문제와
  별개의 저장소 수명주기 이슈다.

### 유지한 보안 기준 (한 줄도 바꾸지 않음)
- 사진 첨부는 `canWrite()`(member·admin·super_admin)만. 게스트·승인 대기·정지·권한 확인 중·확인 실패는
  선택 자체가 잠긴다(`photoBlockMsg()`).
- 5장·5MB 제한, `board-images` 버킷의 MIME 제한(png/jpeg/webp/gif)·RLS·SECURITY DEFINER INSERT 정책 그대로.
- 업로드 경로도 예전과 같은 `posts/YYYY-MM-DD/<uuid>.<ext>`.

---

## 2. 글·댓글 — 등록 직전 광고·스팸 1차 차단

`submitPost()` · `submitComment()` 가 서버로 보내기 **전에** 제목+내용을 검사한다(`spamReason()`).
막히면 등록 요청을 보내지 않고, 글쓰기 폼에는 내용 칸 아래 안내 상자가, 댓글에는 댓글 폼 안내 상자가 뜬다.

| 규칙 id | 잡는 것 |
|---|---|
| `gambling` | 카지노·바카라·파워볼·토토사이트·먹튀·머니상·홀덤·슬롯, "도박 사이트/추천/가입/업체/장" |
| `adult` | 야동, "성인 사이트/영상/용품/채팅", 조건만남, 출장안마, 오피 업소, 휴게텔, 비아그라 |
| `loan` | 불법·무직자·무담보·소액·작업·당일·고금리 대출 |
| `channel` | 오픈채팅·오픈톡, 텔레그램 문의/채널/방, 카톡 문의, 1:1 채팅 문의, `t.me/`, `open.kakao.com` |
| `promo` | 리딩방, 주식·코인 리딩, 투자방, 수익/원금/고수익 보장, 재택·부업 알바 |
| `commercial` | 최저가 판매, 선착순 이벤트, 무료 상담 신청, 제휴 문의, 쿠폰 코드 입력 |
| `short-url` | 단축 URL 호스트(bit.ly, t.co, tinyurl.com, me2.do, han.gl, buly.kr, url.kr, cutt.ly, linktr.ee 등) |
| `many-links` | 링크 3개 이상, 또는 **허용 밖** 링크 2개 이상 |
| `same-link` | 같은 링크 반복 |
| `flood` | 같은 글자·숫자 10회 이상 반복(예: ㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋ) |

### 막지 않는 것 (정상 HSE 글)
- 법령·정부·공단·대학·공공·학술 링크는 허용 목록으로 통과시킨다.
  접미사: `.go.kr` `.or.kr` `.ac.kr` `.re.kr` `.mil.kr` / 호스트: `khsehub.com`, `hse-hub-mu.vercel.app`,
  `kosis.kr`, `pubchem.ncbi.nlm.nih.gov`, `who.int`, `ilo.org`, `osha.gov`, `cdc.gov`, `echa.europa.eu`,
  `unece.org`, `iso.org`, `news.naver.com`, `n.news.naver.com`, `kbs.co.kr`, `imbc.com`, `github.com`, `supabase.co`.
- "성인 남성 3명", "도박중독 예방 교육" 처럼 HSE 문맥의 낱말은 잡지 않도록 문구를 좁혀 두었다
  (예: `도박` 은 사이트·추천·가입·업체·장이 붙을 때만).
- 규칙을 넓히거나 허용 도메인을 추가할 때는 `board.js` 의 `SPAM_RULES` · `SAFE_HOSTS` 만 고치면 된다.

> 2차(관리자 검토·무관 글 숨김·신고)는 이 PR 범위가 아니다. 1차는 **등록 자체를 막는** 단계다.

---

## 3. 확인 방법 (실측)

```bash
python3 tests/board_blur_spam_test.py      # 가림·스팸·화면·설정 무관 가림 + fail-closed·응답 계약 회귀 (98항목)
python3 tests/board_nickname_test.py       # 96항목 — 닉네임·권한·업로드 (새 확인 단계 반영)
python3 tests/board_muse_shots.py          # 29항목 — 게시판 디자인·목록·검색·상세
node tests/jsa-redaction.test.mjs          # 66항목 — 공용 가림 엔진 회귀(JSA)
```

`board_blur_spam_test.py` 가 실제로 보는 것:
- 고른 사진의 두 얼굴 영역이 원본 대비 실제로 바뀌었는지(픽셀 비율 + 모자이크 블록 길이), 배경은 그대로인지
- 가린 사진 첨부 전에는 Storage 요청이 **0건**, 첨부 후 올라간 JPEG 바이트가 **미리보기와 같은 해시**인지
- 편집기에서 네모·브러시로 덧가린 뒤 저장한 결과가 2번째 업로드 바이트와 같은지
- 스팸 글·댓글이 서버 요청 0건으로 막히고 안내가 뜨는지, 정상 글(law.go.kr·kosha.or.kr)은 통과하는지
- 자동 가림 오류·미검증·예외 시 성공 토스트가 뜨지 않고 「자동 가림 실패」로 표시되며 업로드가 0건으로 막히는지,
  「다시 가림」 성공 뒤에만 업로드되는지, 삭제로 제외할 수 있는지, 정상 감지 0곳은 계속 첨부되는지
- 응답 완료 계약 — 불완전·누락(null)·미지 엔진 응답과 `verified !== true` 차단, 의도된 OCR 꺼짐은 수동 확인
  안내와 함께 통과(실제 OCR 실패·미검증은 차단), force 모드 `engine:'off'` 완료 응답 구분, 0곳 감지 카드·첨부 바·
  토스트의 글자·번호판·로고 직접 확인 안내
- PC 1440×900 · 모바일 390×844 가로 넘침 0px, 콘솔 오류 0건, 게스트는 사진 선택 잠김

증거: `deliverables/board-blur/shots/` (pc-01 ~ pc-06, mobile-01 ~ mobile-03), `deliverables/board-blur/result.json`.
