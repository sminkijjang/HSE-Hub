# 로그인 후 돌아갈 화면 (내 작업공간 복귀)

`2026-12-15` · 작업공간에서 로그인하면 포털로 나가던 버그 수정 기록

## 무엇이 문제였나

로그인은 세 갈래로 끝난다.

| 경로 | 돌아오는 주소 | 예전 동작 |
|---|---|---|
| 이메일·비밀번호 | 페이지를 떠나지 않음 | 작업공간 유지 (정상) |
| 카카오·매직링크 (implicit) | `/#access_token=…` | 저장해 둔 주소가 있으면 복귀 (정상) |
| PKCE 설정으로 바뀐 경우 | `/?code=…` | **복귀를 아예 타지 않음** → 포털 홈 |
| 가입 확인 메일 | `/#access_token=…` | **주소를 기억하지 않아** 늘 포털 홈 |
| 메일 인앱 브라우저 등 저장소가 빈 브라우저 | `/#access_token=…` | **기억이 없어** 포털 홈 |

원인은 세 가지였다.

1. `js/auth.js` 의 복귀 판정이 `#access_token=`·`#error=` 해시만 봤다. `?code=`(PKCE)와 `?error=` 는 아예 복귀 대상이 아니었다.
2. 복귀는 `getSession()` 이 세션을 즉시 돌려줄 때만 실행됐다. 토큰 처리가 늦게 끝나 `SIGNED_IN` 으로만 도착하면 복귀를 타지 않았다.
3. 돌아갈 곳을 `sessionStorage`·`localStorage` 에만 저장했다. 메일 앱 인앱 브라우저나 저장소가 비워진 브라우저에서는 남아 있지 않았다. 회원가입(`signUp`)은 아예 저장하지 않았다.

## 어떻게 고쳤나

- **복귀 판정 확대**: `#access_token=`·`#error=`·`?code=`·`?error=` 를 모두 복귀 신호로 본다. `?code=` 는 `exchangeCodeForSession` 으로 한 번 교환을 시도한다(설정이 PKCE 로 바뀌어도 로그인이 되게).
- **복귀 시점 보강**: `getSession()` 과 `onAuthStateChange('SIGNED_IN')` 어느 쪽이 먼저 와도 한 번만 복귀한다(`state.resumed` 로 중복 방지).
- **돌아갈 곳을 주소에도 실음**: `redirectTo` 를 `location.origin + '/?rtn=workspace'` 처럼 만든다(첫 화면에서는 기존처럼 `origin + '/'`). 복귀 주소에 `?rtn=` 이 있으면 저장소가 비어 있어도 그 화면으로 돌아간다. `?rtn=` 은 복귀 직후 주소에서 지운다(`q` 같은 다른 파라미터는 남긴다).
  - Supabase 리다이렉트 허용 목록 실측: `https://hse-hub-mu.vercel.app/?rtn=workspace` 는 그대로 돌려받고, 허용되지 않은 주소는 Site URL 로 떨어진다(`auth/v1/verify` 303 응답으로 확인).
- **가입 확인 메일**: `signUp` 에서도 돌아갈 곳을 기억하고 `emailRedirectTo` 에 실어 보낸다.
- **실패(링크 만료) 복귀**: 돌아갈 곳이 있으면 **조용히** 그 화면으로 돌려보낸다. 작업공간에서 링크를 눌렀으면 포털 홈이 아니라 작업공간 안내 카드에서 바로 다시 시도할 수 있다. 주소의 `#workspace` 도 지우지 않는다(`board.js`).
- **화면 전환 순서**: `index.html` 의 `initUi()` 가 `go()` 로 `data-portal-view` 를 portal 로 되돌려도, 로그인 복귀가 먼저 작업공간을 요청했으면(`WS_REQUESTED`) 다시 작업공간으로 맞춘다. `go('workspace')` 는 브리핑이 아니라 작업공간을 연다.
- **등급 소스**: `#workspace` 접근 판정이 `board.js`(HB)만 보던 것을 공통 인증 모듈(`HSEAuth`) 우선으로 바꿨다. 게시판 모듈이 늦게 뜨거나 없는 화면에서도 로그인한 정회원이 막히지 않는다. 둘 중 세션을 아는 쪽을 먼저 본다(기존 HB 스텁·연동과 호환).

## 검증

`tests/pr_workspace_login_verify.py` — 실제 supabase-js 를 그대로 쓰고 Supabase 응답만 가짜로 바꿔 PC(1440×900)·모바일(390×844)에서 17항목씩 확인한다.

```
python3 tests/pr_workspace_login_verify.py            # 34/34 통과 (2026-12-15)
```

- ① 게이트 → 이메일/비밀번호 로그인 → 작업공간 유지, 헤더 계정 표시
- ② 카카오(implicit) 복귀 → 작업공간 / ④ 복귀 후 새로고침
- ③ `?code=`(PKCE) 복귀 → 작업공간
- ⑤ 저장소가 빈 브라우저의 매직링크·카카오 복귀(`?rtn=`) → 작업공간
- ⑥ 링크 만료 복귀 → 작업공간 안내 카드(포털 홈으로 떨어지지 않음)
- ⑦ 포털에서 로그인하면 예전처럼 포털 유지(회귀 없음)
- ⑧ JS·HTTP 오류 0건, ⑨ 등급이 늦게 와도 작업공간이 열림

기존 회귀: `tests/pr16_auth_return.py` 29/29, `tests/pr17_workspace_stay_save.py` 32/32.

## 남은 것

- 실계정 로그인(카카오·매직링크)은 Preview 에서 직접 확인이 필요하다. 자동 검증은 가짜 백엔드로 경로·타이밍을 재현한 것이다.
- 하위 페이지(`edu.html`·`risk.html`·`jsa.html`)의 해시 경로(`#/certs` 등)는 `?rtn=` 으로 싣지 않는다. 같은 브라우저에서는 기존처럼 `RETURN_KEY` 로 복귀한다.
