/* ============================================================
   K-HSE — 「홈 화면에 추가」 아이콘·이름 클라이언트 보완
   ------------------------------------------------------------
   ■ 이 파일이 필요한 이유
       공식 호스트의 HTML <head> 에는 공식 아이콘·이름(K-HSE)이 들어 있다.
       테스트 호스트(hse-hub-*.vercel.app·Preview·*.pages.dev 등)는 middleware.ts(Vercel
       Routing Middleware)가 그 블록을 「K-HSE 테스트」로 바꿔 내려보낸다.
       그런데 Vercel 이 아닌 곳(Cloudflare Pages 백업 호스트, 로컬 서버 등)에서는
       middleware.ts 가 돌지 않으므로, 같은 규칙을 브라우저에서 한 번 더 맞춰 준다.

   ■ 하는 일 (비공식 호스트에서만)
       <link rel="apple-touch-icon"> 3개, <link rel="manifest">, <meta apple-mobile-web-app-title>,
       <meta name="application-name"> 을 테스트 값으로 바꾼다. 이미 테스트 값이면 아무것도 하지 않는다.

   ■ 하지 않는 일
       제목(<title>·document.title), 공식 호스트의 값, 「오픈 준비 중」 가림(js/coming-soon.js),
       페이지 내용은 건드리지 않는다.

   ■ 판별은 오직 location.hostname 으로만 한다(쿼리·헤더·테스트 플래그 없음).
       khsehub.com · www.khsehub.com  → 공식(손대지 않는다)
       그 밖의 모든 호스트             → 테스트 서버
   ============================================================ */
(function () {
  'use strict';

  var OFFICIAL = ['khsehub.com', 'www.khsehub.com'];
  var TEST = {
    manifest: '/manifest-test.webmanifest',
    icons: {
      '180x180': '/assets/app-icons/apple-touch-icon-test.png',
      '192x192': '/assets/app-icons/apple-touch-icon-test-192.png',
      '512x512': '/assets/app-icons/apple-touch-icon-test-512.png'
    },
    title: 'K-HSE 테스트'
  };

  try {
    var host = (location.hostname || '').toLowerCase();
    if (OFFICIAL.indexOf(host) !== -1) return;

    /* 매니페스트 */
    var manifest = document.querySelector('link[rel="manifest"]');
    if (manifest && manifest.getAttribute('href') !== TEST.manifest) {
      manifest.setAttribute('href', TEST.manifest);
    }

    /* 애플 터치 아이콘 — sizes 로 골라 바꾼다 */
    var icons = document.querySelectorAll('link[rel="apple-touch-icon"]');
    for (var i = 0; i < icons.length; i++) {
      var size = icons[i].getAttribute('sizes');
      if (size && TEST.icons[size]) icons[i].setAttribute('href', TEST.icons[size]);
    }

    /* 홈 화면 이름 */
    var metas = [
      document.querySelector('meta[name="apple-mobile-web-app-title"]'),
      document.querySelector('meta[name="application-name"]')
    ];
    for (var k = 0; k < metas.length; k++) {
      if (metas[k] && metas[k].getAttribute('content') !== TEST.title) {
        metas[k].setAttribute('content', TEST.title);
      }
    }
  } catch (e) { /* 보완 실패가 페이지 동작을 막지 않게 한다 */ }
})();
