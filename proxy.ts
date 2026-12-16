/* ============================================================================
   K-HSE — 호스트별 「홈 화면에 추가」 아이콘·이름 (Vercel Routing Middleware)

   ■ 왜 필요한가
       아이폰에서 "홈 화면에 추가"하면 공식(khsehub.com)과 테스트서버
       (hse-hub-*.vercel.app)가 같은 아이콘·같은 이름으로 보여 구분이 안 됐다.
       iOS는 apple-touch-icon 이 없으면 theme-color 배경 + 제목 첫 글자로 아이콘을
       대신 만들고, 이름은 apple-mobile-web-app-title(없으면 <title>)에서 가져온다.
       이 값들은 HTML <head> 를 읽어 정해지므로 클라이언트 JS 로는 확실하지 않다.
       → 그래서 호스트에 따라 HTML 을 내려보내는 단계(여기)에서 바꾼다.

   ■ 동작 (요청 1건 기준)
       1. 매처(vercel.json proxy.matcher)가 아래 두 조건을 미리 걸러 낸다.
          · 공식 호스트(khsehub.com·www.khsehub.com) → 이 파일이 아예 실행되지 않는다
            (운영 HTML 은 지금과 완전히 동일하게 CDN 정적 파일로 나간다)
          · 내부 원본 요청(?khse-app-identity-raw=1) → 실행되지 않는다(무한 재귀 차단)
       2. 남은 요청 = 테스트 호스트. 원본 정적 HTML 을 그대로 받아(fetch)
          <!-- @app-identity:START --> ~ <!-- @app-identity:END --> 블록만
          「K-HSE 테스트」 값으로 바꿔 내려보낸다. 나머지 바이트는 손대지 않는다.
       3. 원본을 못 받거나 표식을 못 찾으면 아무것도 바꾸지 않고 원래 응답으로 넘긴다
          (이 파일이 고장 나도 사이트는 평소대로 열린다).

   ■ 안전장치
       · 매처가 위 조건을 못 걸러 내는 경우에 대비해 아래에서도 한 번 더 확인한다
         (공식 호스트·원본 요청이면 passThrough).
       · GET·HEAD 만 처리한다. 그 밖의 메서드는 그대로 통과.
       · cache-control: no-store — 테스트 호스트에서 아이콘·이름이 캐시에 눌러앉지 않게.
       · 표식 블록을 찾지 못하면(replace 결과가 같으면) 원본을 그대로 통과시킨다.

   ■ 이 파일이 하지 않는 일
       페이지 내용·스크립트·SEO 메타·「오픈 준비 중」 가림(js/coming-soon.js)은 건드리지 않는다.

   ■ 짝
       index.html · edu.html · jsa.html · risk.html 의 @app-identity 블록(공식 기본값)
       js/app-identity.js (Vercel 이 아닌 호스트를 위한 클라이언트 보완)
       assets/app-icons/ (scripts/generate_app_icons.py 로 생성)
       tests/app_identity_check.py (표식·치환·매니페스트 검사)
   ============================================================================ */

const OFFICIAL_HOSTS = ['khsehub.com', 'www.khsehub.com'];
const RAW_PARAM = 'khse-app-identity-raw';

/* 정적 HTML 과 같은 모양의 테스트 블록 — 표식(START/END)까지 그대로 넣는다. */
const TEST_BLOCK = [
  '<!-- @app-identity:START -->',
  '<link rel="manifest" href="/manifest-test.webmanifest">',
  '<link rel="apple-touch-icon" sizes="180x180" href="/assets/app-icons/apple-touch-icon-test.png">',
  '<link rel="apple-touch-icon" sizes="192x192" href="/assets/app-icons/apple-touch-icon-test-192.png">',
  '<link rel="apple-touch-icon" sizes="512x512" href="/assets/app-icons/apple-touch-icon-test-512.png">',
  '<meta name="apple-mobile-web-app-title" content="K-HSE 테스트">',
  '<meta name="application-name" content="K-HSE 테스트">',
  '<!-- @app-identity:END -->',
].join('\n');

const BLOCK_RE = /<!-- @app-identity:START -->[\s\S]*?<!-- @app-identity:END -->/;

function passThrough(): Response {
  /* Vercel 라우터에 "이 요청은 그대로 진행" 을 알리는 응답(@vercel/functions next() 와 같은 형식).
     이 저장소는 package.json 이 없는 정적 배포라 패키지를 import 하지 않고 헤더로 직접 넘긴다. */
  return new Response(null, { headers: { 'x-middleware-next': '1' } });
}

function hostOf(request: Request, url: URL): string {
  const raw = request.headers.get('host') || url.host || '';
  return raw.toLowerCase().replace(/:\d+$/, '');
}

export default async function proxy(request: Request): Promise<Response> {
  const url = new URL(request.url);

  if (request.method !== 'GET' && request.method !== 'HEAD') return passThrough();
  if (url.searchParams.has(RAW_PARAM)) return passThrough();
  if (OFFICIAL_HOSTS.indexOf(hostOf(request, url)) !== -1) return passThrough();

  const rawUrl = new URL(url.toString());
  rawUrl.searchParams.set(RAW_PARAM, '1');

  let upstream: Response;
  try {
    upstream = await fetch(rawUrl.toString(), {
      headers: { 'x-khse-app-identity': 'raw' },
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch (e) {
    return passThrough();
  }
  if (upstream.status !== 200) return passThrough();

  let html: string;
  try {
    html = await upstream.text();
  } catch (e) {
    return passThrough();
  }

  const replaced = html.replace(BLOCK_RE, TEST_BLOCK);
  if (replaced === html) return passThrough();   /* 표식이 없으면 원본 그대로 */

  return new Response(request.method === 'HEAD' ? null : replaced, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-khse-app-identity': 'test',
    },
  });
}
