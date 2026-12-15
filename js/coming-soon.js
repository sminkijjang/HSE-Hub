/* ============================================================
   HSE Insight Hub — 공식 도메인(khsehub.com) 「오픈 준비 중」 게이트
   ------------------------------------------------------------
   ■ 지금 동작 (SITE_LOCK = true)
       약관·개인정보처리방침·법률 검토가 끝날 때까지 가림 대상 호스트 전체를
       「오픈 준비 중」 화면 하나로 가린다.
         · khsehub.com · www.khsehub.com 의 모든 주소
           (/, /index.html, /jsa.html, /edu.html, /risk.html, /#board, /#workspace, 쿼리 붙은 주소)
         · 백업 호스트 hse-hub-3zv.pages.dev · hse-hub.pages.dev 와 그 하위(브랜치 별칭
           feat-xxx.hse-hub-3zv.pages.dev)까지 같은 화면
         · 본문 첫 페인트 전에 html.csl-on 을 걸고 body 의 다른 자식을 모두 감춘 뒤,
           자체 완결(외부 CSS·이미지 없음) 안내 화면 #csLock 하나만 그린다.
         · 포털 모듈이 body·title 을 건드려도 가림 상태를 되돌린다(0.06·0.4·1.5·3초 + title 감시).
         · 제목·robots 메타를 「오픈 준비 중」으로 바꾼다.
       실측(tests/site_lock_check.py): 화면에 보이는 포털 요소 0개, 클릭·터치가 닿는 곳도
       전부 가림 화면, 쓰기(POST/PUT/PATCH/DELETE) 0건, 콘솔 오류 0건, 가로 넘침 0px.

   ■ 이 방식의 경계 (정확히)
       포털 HTML·모듈 파일 자체는 브라우저가 계속 받아 간다(화면에 그려지지 않고,
       사용자 조작이 없으면 회원가입·글쓰기·AI 호출 같은 쓰기는 일어나지 않는다).
       문서 파싱을 끊는 window.stop() 은 헤드리스 실측에서 프레임이 멈춰 화면 자체가
       안 나오는 문제가 있어 쓰지 않는다.
       HTML 단계에서 아예 내려 보내지 않으려면 호스트 기준 라우팅(vercel.json)이 필요하다
       — 이 저장소에는 아직 없고, 운영 배포로만 검증할 수 있어 이번 범위에서 뺐다.

   ■ SITE_LOCK = false 로 바꾸면 (1차 동작으로 복귀)
       1) edu.html · risk.html : 페이지 콘텐츠 대신 「준비 중」 안내
       2) 모든 페이지의 교육·위험성평가 링크 : 「준비 중」 배지 + 눌리지 않게
       3) index.html 내 작업실의 「내 강의실」·「교육·학습 기록」 탭 : 개편 안내
       4) 자격시험 탭·바로가기·맞춤 기능 스위치 : 「준비 중」 배지와 안내 카드
       (js/edu.js · js/risk.js 의 boot() 첫 줄이 window.HSECS.blocked 를 보고 스스로 멈춘다)

   ■ 판별은 오직 location.hostname 으로만 한다(쿼리·헤더·테스트 플래그 없음).
       khsehub.com · www.khsehub.com          → 가림
       hse-hub-3zv.pages.dev · hse-hub.pages.dev (+ 하위 호스트)
                                              → 가림 (백업 서버도 외부 노출을 막는다)
       hse-hub-mu.vercel.app(개발용) · *.vercel.app(Preview) · localhost · 127.0.0.1
       · 그 밖의 모든 호스트                 → 평소와 동일(포털 전체가 그대로 열린다)

   ■ 이 파일이 하는 일 전체 목록은 위 「SITE_LOCK = false 로 바꾸면」 네 줄이고,
      아래 코드는 그 1차 기능과 가림 화면을 함께 담고 있다.

   ■ 페이지 모듈은 스스로 멈춘다
       js/edu.js · js/risk.js 의 boot() 첫 줄이 window.HSECS.blocked 를 보고 return 한다.
       (숨긴 화면을 그리거나 없는 요소를 만지지 않게 — 콘솔 오류 0건 유지)

   ■ 모듈을 새로 붙일 때
       교육·위험성평가로 가는 <a href="edu.html"> / <a href="risk.html"> 는
       손대지 않아도 이 파일이 자동으로 잡는다. 버튼(onclick 등)으로 이동시키는
       코드를 새로 넣는다면 window.HSECS.blocked 를 먼저 확인한다.
   ============================================================ */
(function () {
  'use strict';

  var LOCK_HOSTS = ['khsehub.com', 'www.khsehub.com'];
  /* 백업 호스트 — Cloudflare Pages(공식 도메인의 예비 서버). 이름 그대로 + 그 하위(브랜치 별칭)까지 가린다.
     hse-hub.pages.dev 는 지금 Cloudflare Access 로도 잠겨 있지만, Access 를 끄더라도 포털이 드러나지 않게 함께 둔다. */
  var LOCK_SUFFIXES = ['hse-hub-3zv.pages.dev', 'hse-hub.pages.dev'];

  /* ============================================================
     SITE_LOCK — 공식 도메인 전체 가림 스위치
       true  : khsehub.com·www.khsehub.com 의 모든 주소가 「오픈 준비 중」 화면 하나
       false : 아래 1차 동작(교육·위험성평가만 준비 중)으로 복귀
     약관·개인정보처리방침·법률 검토가 끝나 사이트를 공개할 때 이 값을 false 로 바꾸고,
     아래 「1) edu.html · risk.html — 준비 중 안내 화면」 블록부터 다시 살리면 된다.
     ============================================================ */
  var SITE_LOCK = true;

  var host = String((window.location && window.location.hostname) || '')
    .toLowerCase().replace(/\.$/, '');
  var official = LOCK_HOSTS.indexOf(host) !== -1
    || LOCK_SUFFIXES.some(function (s) {
      return host === s || host.slice(-(s.length + 1)) === '.' + s;
    });
  var path = String((window.location && window.location.pathname) || '').toLowerCase();
  var kind = /(^|\/)edu\.html\/?$/.test(path) ? 'edu'
    : /(^|\/)risk\.html\/?$/.test(path) ? 'risk' : '';

  /* 다른 모듈이 읽는 공개 값 — 호스트와 무관하게 항상 존재한다 */
  window.HSECS = {
    official: official,
    host: host,
    kind: kind,
    siteLocked: official && SITE_LOCK,   /* 전체 가림 중이면 true — 다른 모듈이 먼저 멈춘다 */
    blocked: official && !!kind,
    certBlocked: official          /* 자격시험 탭·시험장도 공식 도메인에서는 준비 중 */
  };

  if (!official) return;   /* 개발용(Vercel)·Preview·로컬·그 밖의 호스트: 아무것도 하지 않는다 */

  /* 공식 도메인 전체를 「오픈 준비 중」 안내 화면 하나로 가린다 */
  if (SITE_LOCK) { renderSiteLock(); return; }

  try { document.documentElement.classList.add('cs-on'); } catch (e) {}
  /* 준비 중 페이지는 본문을 그리기 전에 먼저 가린다(헤더·푸터만 먼저 보이게) — 깜박임 방지 */
  if (window.HSECS.blocked) { try { document.documentElement.classList.add('cs-blocked'); } catch (e) {} }

  /* ---------------- 스타일 ---------------- */
  var CSS = [
    /* 눌리지 않는 링크 — 모양은 그대로 두고 색·커서만 죽인다 */
    '.cs-off{opacity:.72;cursor:not-allowed}',
    '.cs-off:hover,.cs-off:focus{color:inherit;border-color:inherit}',
    '.cs-pill{display:inline-flex;align-items:center;margin-left:6px;padding:1px 6px;border-radius:999px;',
    '  font-size:9.5px;font-weight:800;line-height:1.65;letter-spacing:-.01em;white-space:nowrap;flex:none;',
    '  color:#92400E;background:#FEF3C7;border:1px solid #FCD34D}',
    '.uh-dlist .cs-pill,.hb-footer-nav .cs-pill,.uh-panel .cs-pill{font-size:9px;margin-left:5px;padding:0 5px}',
    /* 작업실 탭·바로가기 안의 배지는 조금 작게 */
    '.uh-ws-tabs .cs-pill,.ws-quick-a .cs-pill{font-size:9px;margin-left:5px;padding:0 5px}',
    /* CTA 줄(첫 화면 교육 패널 등)은 원래 오른쪽 화살표가 있던 자리에 배지를 둔다 */
    '.mx-path-row .cs-pill{margin-left:auto}',
    '.cs-hid{display:none !important}',
    /* 준비 중 페이지 — 안내를 그리기 전에 본문·플레이어를 먼저 가린다 */
    'html.cs-blocked #mainWrap>section{display:none !important}',
    'html.cs-blocked #viewPlayer,html.cs-blocked #viewPlayerA{display:none !important}',

    /* 준비 중 화면 */
    '.cs-wrap{max-width:1080px;margin:0 auto}',
    '.cs-wrap .uh-hero{margin-top:2px}',
    '.cs-hero-tags{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}',
    '.cs-chip{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;',
    '  font-size:11px;font-weight:800;letter-spacing:.01em}',
    '.cs-chip.now{background:rgba(245,158,11,.16);border:1px solid rgba(245,158,11,.38);color:#FDE68A}',
    '.cs-chip.soft{background:rgba(110,231,211,.12);border:1px solid rgba(110,231,211,.30);color:#A7F3E6}',
    '.cs-chip.line{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.18);color:#CBD5E1}',
    '.cs-btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}',
    '.cs-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:42px;padding:0 15px;',
    '  border-radius:12px;font:inherit;font-size:13px;font-weight:800;text-decoration:none;cursor:pointer;',
    '  border:1px solid rgba(255,255,255,.26);background:rgba(255,255,255,.10);color:#fff;transition:background .14s,border-color .14s}',
    '.cs-btn:hover{background:rgba(255,255,255,.18);border-color:rgba(255,255,255,.42)}',
    '.cs-btn.primary{background:#0B7A68;border-color:#0B7A68}',
    '.cs-btn.primary:hover{background:#09614F;border-color:#09614F}',
    '.cs-btn svg{width:15px;height:15px;flex:none}',
    '.cs-btn:focus-visible{outline:3px solid rgba(245,158,11,.6);outline-offset:2px}',

    '.cs-sec{margin-top:20px}',
    '.cs-sec-h{display:flex;align-items:center;gap:8px;margin:0 0 4px;font-size:15px;font-weight:900;',
    '  letter-spacing:-.02em;color:#142033}',
    '.cs-sec-h i{display:block;width:3px;height:15px;border-radius:2px;background:#0B7A68;flex:none}',
    '.cs-sec-sub{margin:0 0 12px;font-size:12px;line-height:1.6;color:#6B7A90}',
    '.cs-cards{display:grid;gap:10px;grid-template-columns:1fr}',
    '@media (min-width:768px){.cs-cards{grid-template-columns:repeat(3,minmax(0,1fr))}}',
    '.cs-card{background:#fff;border:1px solid #DCE5EF;border-radius:14px;padding:16px;',
    '  box-shadow:0 1px 2px rgba(15,23,42,.05)}',
    '.cs-card-top{display:flex;align-items:center;gap:8px;margin-bottom:6px}',
    '.cs-card-ic{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;',
    '  border-radius:9px;background:#E6F4F1;color:#0B7A68}',
    '.cs-card-ic svg{width:16px;height:16px}',
    '.cs-card h3{margin:0;font-size:13px;font-weight:900;color:#142033;letter-spacing:-.01em}',
    '.cs-card p{margin:0;font-size:12px;line-height:1.65;color:#4B5A70}',
    '.cs-card .cs-state{display:inline-flex;margin-top:9px;padding:2px 8px;border-radius:7px;',
    '  font-size:10px;font-weight:800;color:#B45309;background:#FEF3E2;border:1px solid #F3D4A8}',

    '.cs-live{margin-top:20px;background:#fff;border:1px solid #DCE5EF;border-radius:14px;padding:16px 18px;',
    '  box-shadow:0 1px 2px rgba(15,23,42,.05)}',
    '.cs-live h2{margin:0;font-size:14px;font-weight:900;color:#142033;letter-spacing:-.02em}',
    '.cs-live p{margin:4px 0 0;font-size:12px;line-height:1.6;color:#6B7A90}',
    '.cs-live ul{display:flex;flex-wrap:wrap;gap:7px;margin:12px 0 0;padding:0;list-style:none}',
    '.cs-live a{display:inline-flex;align-items:center;gap:6px;padding:7px 11px;border-radius:10px;',
    '  border:1px solid #DCE5EF;background:#F6F8FB;color:#142033;font-size:12px;font-weight:800;',
    '  text-decoration:none;white-space:nowrap;flex:0 0 auto}',
    '.cs-live a svg{width:14px;height:14px;flex:none}',
    '.cs-live a:hover{border-color:#0B7A68;background:#E6F4F1;color:#09614F}',

    /* 내 작업실 안내 */
    '.cs-ws{margin-bottom:12px}',
    '.cs-note{display:flex;gap:12px;align-items:flex-start;padding:15px 16px;border-radius:13px;',
    '  background:#FFFBF0;border:1px solid #F3D4A8}',
    '.cs-note-ic{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;flex:none;',
    '  border-radius:10px;background:#FEF3E2;border:1px solid #F3D4A8;color:#B45309}',
    '.cs-note-ic svg{width:17px;height:17px}',
    '.cs-note b{display:block;font-size:13px;font-weight:900;color:#7C4A03;letter-spacing:-.01em}',
    '.cs-note p{margin:3px 0 0;font-size:12px;line-height:1.65;color:#8A5A12}',
    '.cs-note .cs-note-links{display:flex;flex-wrap:wrap;gap:7px;margin-top:9px}',
    '.cs-note .cs-note-links a{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:9px;',
    '  border:1px solid #E7C38A;background:#fff;color:#7C4A03;font-size:11.5px;font-weight:800;text-decoration:none}',
    '.cs-note .cs-note-links a:hover{background:#FEF3E2}'
  ].join('\n');

  try {
    var st = document.createElement('style');
    st.id = 'csStyles';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}

  /* ---------------- 공통 ---------------- */
  function qa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, html) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (html != null) d.innerHTML = html;
    return d;
  }
  function hide(node) { if (node) node.classList.add('cs-hid'); }

  var SVG = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10.5L12 4l8 6.5V20H4z"/><path d="M9.5 20v-5h5v5"/></svg>',
    jsa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"/><path d="M10 11h6M10 15h4"/></svg>',
    law: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v16M7.5 20h9M5 8h14"/><path d="M8 8l-3 4.5h6zM16 8l-3 4.5h6z"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 016.5 4H20v14H6.5A2.5 2.5 0 004 20.5z"/><path d="M8 8h8M8 12h6"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4v6c0 4.4-3.4 7.6-8 8-4.6-.4-8-3.6-8-8V7l8-4z"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>',
    cap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M6 10.5V15c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5"/><path d="M21 8v5"/></svg>',
    cone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7.5 17h-15z"/><path d="M8.6 15h6.8M10.3 9.5h3.4"/></svg>'
  };

  /* ============================================================
     0) SITE_LOCK — 공식 도메인 전체 「오픈 준비 중」 화면
     ------------------------------------------------------------
     · <head> 의 이 스크립트가 본문을 하나도 그리기 전에 실행된다.
       1. html.csl-on + body 의 다른 자식 전부 display:none (첫 페인트 전부터)
       2. 안내 화면(#csLock)을 자체 완결(CSS·SVG 인라인, 외부 의존 없음)으로 그린다
       3. 포털 모듈이 나중에 body·title 을 건드리면 되돌린다(guard)
     · 문구는 실명·회사명·직함 없이, 현장 실무자가 「곧 무엇이 열릴지」 궁금해지는 티저로 짧게.
     ============================================================ */
  function renderSiteLock() {
    var LOCK_CSS = [
      'html.csl-on{background:#EEF2F8}',
      'html.csl-on body{margin:0!important;overflow:hidden!important}',
      /* 포털은 첫 페인트 전부터 감춘다 — 안내 화면(#csLock)만 보이게 */
      'html.csl-on body>*:not(#csLock){display:none!important}',
      '.csl{position:fixed;inset:0;z-index:2147483000;overflow-y:auto;overflow-x:hidden;',
      '  -webkit-overflow-scrolling:touch;color:#142033;display:flex;flex-direction:column;',
      '  background:radial-gradient(980px 540px at 50% -12%,#E6EDF7 0%,#EDF2F8 46%,#F6F8FB 100%);',
      '  font-family:"Pretendard","Pretendard Variable","Noto Sans KR",-apple-system,BlinkMacSystemFont,',
      '  "Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;',
      '  -webkit-font-smoothing:antialiased;word-break:keep-all;letter-spacing:-.01em}',
      '.csl *{box-sizing:border-box}',
      /* 화면이 넉넉하면 가운데에 앉히고, 모자라면 위에서부터 스크롤된다(자동 여백) */
      '.csl-in{width:100%;max-width:1000px;margin:auto;',
      '  padding:clamp(18px,3.6vw,40px) clamp(16px,3.4vw,26px) 34px;',
      '  display:flex;flex-direction:column;gap:clamp(16px,2.4vw,24px)}',
      /* 브랜드 */
      '.csl-brand{display:inline-flex;align-items:center;gap:10px;min-width:0}',
      '.csl-mark{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;flex:none;',
      '  border-radius:12px;background:linear-gradient(142deg,#0B7A68,#0D5B5E);color:#8BF2DC;',
      '  box-shadow:0 8px 18px -9px rgba(11,122,104,.75)}',
      '.csl-mark svg{width:21px;height:21px}',
      '.csl-brand b{display:block;font-size:16px;font-weight:900;line-height:1.25;letter-spacing:-.022em;color:#0F172A}',
      '.csl-brand small{display:block;margin-top:2px;font-size:11.5px;font-weight:700;color:#6B7C94;letter-spacing:.01em}',
      /* 히어로 — 포털 첫 화면(.mx-hero)과 같은 네이비→딥틸 배너 */
      '.csl-hero{position:relative;overflow:hidden;border-radius:26px;padding:clamp(24px,4.2vw,44px);',
      '  color:#EAF0FA;background:',
      '    radial-gradient(620px 320px at 88% -12%,rgba(47,191,159,.38),transparent 62%),',
      '    radial-gradient(520px 300px at -8% 115%,rgba(29,95,196,.35),transparent 60%),',
      '    linear-gradient(135deg,#0C1F3E,#12305C 58%,#0A3D34);',
      '  box-shadow:0 18px 44px -24px rgba(13,33,66,.6)}',
      '.csl-chip{display:inline-flex;align-items:center;gap:7px;margin:0 0 16px;padding:5px 12px;',
      '  border-radius:999px;background:rgba(240,168,69,.16);border:1px solid rgba(240,168,69,.42);',
      '  color:#FFC978;font-size:12px;font-weight:800;letter-spacing:.01em;white-space:nowrap}',
      '.csl-chip .dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}',
      '.csl-hero h1{margin:0 0 14px;font-size:clamp(25px,4.4vw,42px);line-height:1.22;',
      '  letter-spacing:-.035em;font-weight:900;color:#fff}',
      '.csl-hero h1 .hl{color:#5EE0C3}',
      '.csl-hero h1 .br{display:block}',
      /* 브랜드 워터마크 — 오른쪽 빈 자리를 조용히 채운다(글자 없이) */
      '.csl-wm{position:absolute;right:-56px;top:50%;transform:translateY(-50%);width:330px;height:330px;',
      '  color:#5EE0C3;opacity:.075;pointer-events:none;display:none}',
      '.csl-wm svg{width:100%;height:100%}',
      '@media (min-width:820px){.csl-wm{display:block}}',
      '.csl-hero>*:not(.csl-wm){position:relative;z-index:1}',
      '.csl-lead{margin:0;max-width:36em;font-size:clamp(14px,1.55vw,16px);line-height:1.7;color:#C7D6EC}',
      '.csl-lead2{margin:13px 0 0;padding-top:13px;max-width:38em;border-top:1px solid rgba(255,255,255,.13);',
      '  font-size:clamp(12.5px,1.35vw,13.5px);line-height:1.72;color:rgba(199,214,236,.8)}',
      /* 티저 카드 — 3장(01 브리핑 · 02 AI JSA · 03 커뮤니티·교육)
         모바일 1열 → 700px 부터 3열. 3장이라 어떤 폭에서도 빈 칸·외톨이 카드가 생기지 않는다 */
      '.csl-cards{display:grid;gap:12px;grid-template-columns:1fr;align-items:stretch}',
      '@media (min-width:700px){.csl-cards{grid-template-columns:repeat(3,minmax(0,1fr))}}',
      '.csl-card{position:relative;background:#fff;border:1px solid #DDE6F0;border-radius:16px;',
      '  padding:18px 18px 20px;box-shadow:0 1px 3px rgba(13,33,66,.06),0 6px 18px rgba(13,33,66,.05)}',
      '.csl-ic{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;',
      '  margin-bottom:12px;border-radius:11px;background:#E0F2EE;color:#0B7A68}',
      '.csl-ic svg{width:20px;height:20px}',
      '.csl-no{position:absolute;top:18px;right:18px;font-size:11px;font-weight:900;',
      '  letter-spacing:.08em;color:#B7C4D4;font-variant-numeric:tabular-nums}',
      '.csl-card h2{margin:0 0 6px;font-size:15px;font-weight:900;line-height:1.35;',
      '  letter-spacing:-.022em;color:#142033}',
      '.csl-card p{margin:0;font-size:13px;line-height:1.65;color:#5B6B82}',
      /* 바닥 */
      '.csl-foot{display:flex;align-items:center;justify-content:center;gap:8px;padding-top:4px;',
      '  font-size:11.5px;font-weight:700;letter-spacing:.02em;color:#8496AE}'
    ].join('\n');

    var SVG_WM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width=".6" '
      + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6l7-3z"/>'
      + '<path d="M9.2 12l2 2 3.8-4.2"/></svg>';

    var SVG_SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
      + 'stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6l7-3z"/>'
      + '<path d="M9 12l2 2 4-4.5"/></svg>';
    var SVG_BRIEF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" '
      + 'stroke-linejoin="round" aria-hidden="true"><path d="M4 5h13v14H6a2 2 0 01-2-2z"/><path d="M17 8h3v9a2 2 0 01-2 2h-1"/>'
      + '<path d="M7 9h7M7 12.5h7M7 16h4"/></svg>';
    var SVG_JSA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" '
      + 'stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"/><path d="M10 11h6M10 15h4"/></svg>';
    var SVG_TALK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" '
      + 'stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/></svg>';

    var TEASERS = [
      ['01', SVG_BRIEF, '오늘의 HSE 브리핑', '출근 5분, 오늘 꼭 봐야 할 법령·사고 변화만.'],
      ['02', SVG_JSA, 'AI JSA · 현장 분석', '작업 사진 한 장이면 위험요인과 대책까지.'],
      ['03', SVG_TALK, '실무자 커뮤니티 · 교육', '현장의 답을 나누고, 배움은 끊기지 않게.']
    ];

    var cards = TEASERS.map(function (t) {
      return '<article class="csl-card">'
        + '<span class="csl-no">' + t[0] + '</span>'
        + '<span class="csl-ic">' + t[1] + '</span>'
        + '<h2>' + t[2] + '</h2>'
        + '<p>' + t[3] + '</p>'
        + '</article>';
    }).join('');

    var HTML =
      '<div class="csl" id="csLock" role="main" aria-labelledby="cslTitle">'
      + '<div class="csl-in">'
      + '<div class="csl-brand">'
      + '<span class="csl-mark" aria-hidden="true">' + SVG_SHIELD + '</span>'
      + '<span><b>K-HSE Insight Hub</b><small>안전보건·환경 실무 플랫폼</small></span>'
      + '</div>'
      + '<section class="csl-hero">'
      + '<span class="csl-wm" aria-hidden="true">' + SVG_WM + '</span>'
      + '<p class="csl-chip"><span class="dot" aria-hidden="true"></span>COMING SOON · 정식 오픈 준비 중</p>'
      + '<h1 id="cslTitle">현장의 모든 안전·환경 실무,<span class="br"></span>곧 <span class="hl">한 화면</span>에서 만납니다.</h1>'
      + '<p class="csl-lead">법령과 사고, 화학물질부터 AI 작업안전분석까지 — 현장에서 매번 따로 찾고 만들던 '
      + '실무 기준을 한곳에 모으고 있습니다.</p>'
      + '<p class="csl-lead2">더 안전하고 정확한 서비스로 인사드리기 위해 지금은 최종 점검과 '
      + '약관·개인정보 보호 체계를 정비하고 있습니다.</p>'
      + '</section>'
      + '<section class="csl-cards" aria-label="준비 중인 기능">' + cards + '</section>'
      + '<p class="csl-foot">K-HSE Insight Hub · 정식 오픈 준비 중</p>'
      + '</div>'
      + '</div>';

    /* 1) 포털 모듈이 나중에 body 나 title 을 건드려도 되돌릴 수 있게 guard 를 둔다(아래 5번).
          브라우저가 문서 읽기를 멈추게 하는 window.stop() 은 쓰지 않는다:
          헤드리스 실측에서 프레임이 멈춰(스크린샷·페인트 불가) 화면 자체가 안 나오는 사례가 있었다. */

    /* 2) 스타일 — body 의 다른 자식은 첫 페인트 전부터 display:none */
    try {
      var st = document.createElement('style');
      st.id = 'cslStyles';
      st.textContent = LOCK_CSS;
      (document.head || document.documentElement).appendChild(st);
    } catch (e) {}

    /* 3) 안내 화면을 body 첫 자식으로 넣는다(본문이 아직 없으면 빈 body 를 만든다) */
    var body = document.body;
    if (!body) {
      body = document.createElement('body');
      document.documentElement.appendChild(body);
    }
    try {
      var holder = document.createElement('div');
      holder.innerHTML = HTML;
      body.insertBefore(holder.firstChild, body.firstChild);
    } catch (e) {}

    try { document.documentElement.classList.add('csl-on'); } catch (e) {}

    /* 4) 제목·검색 노출 정리(공개 전 화면은 색인하지 않는다 — HTTP 헤더가 아니라 메타라 보조 수단) */
    try {
      document.title = 'K-HSE Insight Hub · 정식 오픈 준비 중';
      Array.prototype.forEach.call(document.querySelectorAll('meta[name="robots"]'), function (m) {
        if (m.parentNode) m.parentNode.removeChild(m);
      });
      var r = document.createElement('meta');
      r.setAttribute('name', 'robots');
      r.setAttribute('content', 'noindex,follow');
      document.head.appendChild(r);
    } catch (e) {}

    /* 5) 안전장치 — 포털 모듈이 body·제목을 건드려도 안내 화면이 최상위에, 제목이 가림 제목으로 남게 한다 */
    var guard = function () {
      try {
        document.documentElement.classList.add('csl-on');
        if (document.title !== 'K-HSE Insight Hub · 정식 오픈 준비 중') {
          document.title = 'K-HSE Insight Hub · 정식 오픈 준비 중';
        }
        var lock = document.getElementById('csLock');
        if (lock && lock.parentNode !== document.body) { document.body.appendChild(lock); }
      } catch (e) {}
    };
    guard();
    setTimeout(guard, 60);
    setTimeout(guard, 400);
    setTimeout(guard, 1500);
    setTimeout(guard, 3000);
    /* settings.js(사이트 설정) 등이 <title> 을 다시 쓰면 그대로 되돌린다 */
    try {
      var tEl = document.querySelector('title');
      if (tEl && window.MutationObserver) {
        new MutationObserver(guard).observe(tEl, { childList: true, characterData: true, subtree: true });
      }
    } catch (e) {}
  }

  /* ============================================================
     1) edu.html · risk.html — 준비 중 안내 화면
     ============================================================ */
  var COPY = {
    edu: {
      docTitle: '안전보건교육 준비 중 — K-HSE Insight Hub',
      chips: [
        ['now', '안전보건교육 개편 중'],
        ['soft', '법정안전보건교육 · 전문화교육'],
        ['line', '공개 일정은 추후 안내']
      ],
      title: '안전보건교육 서비스 <span class="hl">준비 중</span>',
      lead: '법정안전보건교육과 전문화교육을 <b>현장에서 바로 쓸 수 있는 과정</b>으로 다시 만들고 있습니다. '
        + '교안·사진·퀴즈를 새 기준으로 점검하고 있으며, 개편이 끝나면 이 주소에서 그대로 열립니다.',
      cards: [
        ['book', '법정안전보건교육', '채용 시·단기간·정기·특별교육 과정을 실제 사고사례와 법정 요구사항에 맞춰 다시 쓰고 있습니다.'],
        ['cap', '전문화교육', '실무 심화 과정과 산업안전지도사 1·2·3차 과정을 한 흐름으로 정리하고 있습니다.'],
        ['shield', '위험성평가', '위험성평가 교육은 이 안의 전문화 교육 과정으로 옮겨 다시 설계합니다.']
      ]
    },
    risk: {
      docTitle: '위험성평가 교육 준비 중 — K-HSE Insight Hub',
      chips: [
        ['now', '전문화 교육으로 개편 중'],
        ['soft', '안전보건교육 안으로 통합'],
        ['line', '공개 일정은 추후 안내']
      ],
      title: '위험성평가 교육 <span class="hl">준비 중</span>',
      lead: '위험성평가 교육은 <b>안전보건교육 안의 전문화 교육 과정</b>으로 옮겨 다시 설계하고 있습니다. '
        + '법적 근거 → 이론 → 현장 사례 → 실습 판정 순서는 그대로 두고, 과정 구조와 교안을 새로 만들고 있습니다.',
      cards: [
        ['shield', '위험성평가 실무', '요인 파악부터 위험성 결정까지 실습 중심으로 다시 구성합니다.'],
        ['book', '법령 근거', '산업안전보건법 제36조·시행규칙 제37조의2~4와 고시 기준을 교안에 다시 대조합니다.'],
        ['cap', '전문화 교육 과정', '개편이 끝나면 안전보건교육의 전문화 교육 과정에서 이어서 들을 수 있습니다.']
      ]
    }
  };

  function liveLinks() {
    return [
      ['index.html', SVG.home, '포털 홈'],
      ['index.html#briefing', SVG.law, '오늘의 브리핑'],
      ['index.html#laws', SVG.law, '법령·KOSHA GUIDE'],
      ['index.html#chem', SVG.cone, '화학물질 규제·MSDS'],
      ['jsa.html', SVG.jsa, 'AI JSA'],
      ['index.html#board', SVG.book, '정보공유 게시판']
    ];
  }

  function buildNotice(k) {
    var c = COPY[k] || COPY.edu;
    var wrap = el('div', 'cs-wrap');
    wrap.setAttribute('data-cs-notice', k);

    var chips = c.chips.map(function (ch) {
      return '<span class="cs-chip ' + ch[0] + '">' + ch[1] + '</span>';
    }).join('');

    var cards = c.cards.map(function (cd) {
      return '<div class="cs-card">'
        + '<div class="cs-card-top"><span class="cs-card-ic">' + (SVG[cd[0]] || SVG.book) + '</span>'
        + '<h3>' + cd[1] + '</h3></div>'
        + '<p>' + cd[2] + '</p>'
        + '<span class="cs-state">개편 준비 중</span>'
        + '</div>';
    }).join('');

    var live = liveLinks().map(function (l) {
      return '<li><a href="' + l[0] + '">' + l[1] + l[2] + '</a></li>';
    }).join('');

    wrap.innerHTML =
      '<div class="uh-hero">'
      + '<div class="uh-hero-in">'
      + '<div class="cs-hero-tags">' + chips + '</div>'
      + '<h1>' + c.title + '</h1>'
      + '<p class="uh-hero-lead">' + c.lead + '</p>'
      + '<div class="cs-btns">'
      + '<a class="cs-btn primary" href="index.html">' + SVG.home + '포털 홈으로</a>'
      + '<a class="cs-btn" href="jsa.html">' + SVG.jsa + 'AI JSA 열기</a>'
      + '<a class="cs-btn" href="index.html#laws">' + SVG.law + '법령 검색하기</a>'
      + '</div>'
      + '</div>'
      + '</div>'

      + '<section class="cs-sec" aria-labelledby="csCardsTitle">'
      + '<h2 class="cs-sec-h" id="csCardsTitle"><i></i>' + (k === 'risk' ? '이렇게 바뀝니다' : '무엇을 준비하고 있나요') + '</h2>'
      + '<p class="cs-sec-sub">확인된 내용만 적었습니다. 공개 시점과 과정 목록은 개편이 끝난 뒤 이 화면에서 안내합니다.</p>'
      + '<div class="cs-cards">' + cards + '</div>'
      + '</section>'

      + '<section class="cs-live" aria-labelledby="csLiveTitle">'
      + '<h2 id="csLiveTitle">그동안 이곳에서 쓸 수 있는 것</h2>'
      + '<p>교육 영역만 준비 중입니다. 포털의 브리핑·법령·화학물질·사고사례와 AI JSA는 지금 그대로 동작합니다.</p>'
      + '<ul>' + live + '</ul>'
      + '</section>';

    return wrap;
  }

  function renderNotice(k) {
    var main = $('mainWrap') || document.querySelector('main');
    if (!main) return;

    /* 기존 콘텐츠는 지우지 않고 감춘다(되돌리기 쉽게 남겨 둔다) */
    Array.prototype.forEach.call(main.children, function (ch) {
      if (ch.getAttribute && ch.getAttribute('data-cs-notice')) return;
      ch.classList.add('cs-hid');
      try { ch.style.display = 'none'; } catch (e) {}
    });
    main.insertBefore(buildNotice(k), main.firstChild);

    /* main 밖에 떠 있는 교육 전용 화면(플레이어·모달)도 감춘다 */
    ['viewPlayer', 'viewPlayerA', 'settingsModal', 'videoModal'].forEach(function (id) {
      var n = $(id);
      if (n) { n.classList.add('cs-hid'); try { n.style.display = 'none'; } catch (e) {} }
    });

    try { document.title = (COPY[k] || COPY.edu).docTitle; } catch (e) {}

    /* 준비 중인 화면은 검색에 남기지 않는다(공개 시 이 줄이 사라진다) */
    try {
      qa('meta[name="robots"]').forEach(function (m) { m.parentNode.removeChild(m); });
      var r = document.createElement('meta');
      r.setAttribute('name', 'robots');
      r.setAttribute('content', 'noindex,follow');
      document.head.appendChild(r);
    } catch (e) {}
  }

  /* ============================================================
     2) 교육·위험성평가 링크 — 「준비 중」 배지 + 눌리지 않게
     ============================================================ */
  function linkKind(a) {
    var raw = a.getAttribute('href');
    if (!raw) return '';
    var h = String(raw).trim();
    if (/^https?:/i.test(h)) {
      try {
        var u = new URL(h, window.location.href);
        var hh = u.hostname.toLowerCase().replace(/\.$/, '');
        var locked = LOCK_HOSTS.indexOf(hh) !== -1 || LOCK_SUFFIXES.some(function (s) {
          return hh === s || hh.slice(-(s.length + 1)) === '.' + s;
        });
        if (!locked) return '';
        h = u.pathname;
      } catch (e) { return ''; }
    }
    if (h.indexOf('//') === 0) return '';
    h = h.split('#')[0].split('?')[0].replace(/^\.\//, '').replace(/^\/+/, '');
    if (/^edu(\.html)?$/i.test(h)) return 'edu';
    if (/^risk(\.html)?$/i.test(h)) return 'risk';
    return '';
  }

  function disableLink(a, k) {
    if (!a || a.getAttribute('data-cs-off')) return;
    a.setAttribute('data-cs-off', k);
    a.removeAttribute('href');
    a.removeAttribute('target');
    a.setAttribute('aria-disabled', 'true');
    if (!a.getAttribute('title')) a.setAttribute('title', '준비 중 — 개편이 끝나면 열립니다');
    var go = a.querySelector('.go-ic, .uh-go');
    if (go) go.style.display = 'none';
    if (!a.querySelector('.cs-pill')) {
      var pill = el('span', 'cs-pill', '준비 중');
      a.appendChild(pill);
    }
    a.classList.add('cs-off');
  }

  function decorateLinks() {
    qa('a[href]').forEach(function (a) {
      var k = linkKind(a);
      if (k) disableLink(a, k);
    });
  }

  /* ============================================================
     3) 내 작업실 — 「내 강의실」·「교육·학습 기록」 탭 안내
     ============================================================ */
  function noteBlock(title, body) {
    return '<div class="cs-note">'
      + '<span class="cs-note-ic">' + SVG.cap + '</span>'
      + '<div><b>' + title + '</b><p>' + body + '</p>'
      + '<span class="cs-note-links">'
      + '<a href="index.html#briefing">오늘의 브리핑</a>'
      + '<a href="index.html#laws">법령 검색</a>'
      + '<a href="jsa.html">AI JSA</a>'
      + '</span></div>'
      + '</div>';
  }

  function gatePanel(id, title, body) {
    var panel = $(id);
    if (!panel) return;
    if (panel.querySelector('.cs-ws')) return;
    Array.prototype.forEach.call(panel.children, function (ch) { hide(ch); });
    var box = el('div', 'ws-card cs-ws');
    box.innerHTML = noteBlock(title, body);
    panel.insertBefore(box, panel.firstChild);
  }

  function gateWorkspace() {
    gatePanel('wsPanelClass', '안전보건교육 개편 준비 중',
      '지금 듣던 강의 기록은 이 브라우저에 그대로 남아 있습니다. 개편된 과정이 열리면 「내 강의실」에서 이어 들을 수 있습니다.');
    gatePanel('wsPanelEdu', '교육·학습 기록 개편 준비 중',
      '기존 학습 진도와 이수 기록은 지워지지 않습니다. 새 교육 과정이 열리면 이 탭에서 다시 확인할 수 있습니다.');

    /* 첫 화면 「현재 강의실」 요약 — 목록 대신 한 줄 안내 */
    var home = $('wsHomeClass');
    if (home && !home.getAttribute('data-cs-gated')) {
      home.setAttribute('data-cs-gated', '1');
      hide(home);
      var note = el('div', 'cs-note');
      note.innerHTML = '<span class="cs-note-ic">' + SVG.cap + '</span>'
        + '<div><b>안전보건교육 개편 준비 중</b>'
        + '<p>듣던 강의 기록은 그대로 남아 있습니다. 개편된 과정이 열리면 여기서 이어서 들을 수 있습니다.</p></div>';
      if (home.parentNode) home.parentNode.insertBefore(note, home);
    }
  }

  /* ============================================================
     4) 자격시험 — 「준비 중」 (탭 · 첫 화면 바로가기 · 맞춤 기능 스위치)
     ------------------------------------------------------------
     공식 도메인에서만 막는다.
       · 탭·바로가기는 링크를 죽이지 않고 배지만 달아, 누르면 안내 카드를 보게 한다
       · 맞춤 기능 스위치는 새로 켜지 못하게 잠근다(이미 켠 사람의 기록은 그대로)
       · 시험장 모듈(js/cert-quiz.js)은 window.HSECS.certBlocked 를 보고 그리지 않는다
     *.vercel.app·Preview·로컬에서는 이 함수가 흔들리지 않는다(official 이면 여기까지 온다).
     ============================================================ */
  function addPill(node) {
    if (!node || node.querySelector('.cs-pill')) return;
    node.appendChild(el('span', 'cs-pill', '준비 중'));
  }

  function gateCert() {
    gatePanel('wsPanelCert', '자격시험 준비 중',
      '산업안전지도사(화공안전) 모의고사를 새 기준으로 다시 만들고 있습니다. 개편이 끝나면 이 탭에서 그대로 열리고, '
      + '지금까지 폴 기록과 오답 노트는 지워지지 않습니다.');

    /* 탭과 첫 화면 바로가기 — 누르면 위 안내 카드가 열린다 */
    qa('[data-ws-tab="cert"]').forEach(function (b) {
      addPill(b);
      if (!b.getAttribute('title')) b.setAttribute('title', '준비 중 — 개편이 끝나면 열립니다');
    });

    /* 맞춤 기능 스위치 — 새로 켜지 못하게 잠근다 */
    var sw = qa('#wsFeatureCard .cq-switch')[0];
    if (sw) {
      sw.classList.add('cs-off');
      sw.setAttribute('aria-disabled', 'true');
      sw.setAttribute('title', '준비 중 — 개편이 끝나면 켤 수 있습니다');
    }
    var label = $('cqPrefLabel');
    if (label) {
      addPill(label.querySelector('b'));
      var small = label.querySelector('small');
      if (small) {
        small.textContent = '산업안전지도사(화공안전) 모의고사를 새 기준으로 다시 만들고 있습니다. '
          + '개편이 끝나면 이 스위치로 탭을 켜서 그대로 풀 수 있고, 지금까지 폴 기록과 오답 노트는 지워지지 않습니다.';
      }
    }
    var t = $('cqPrefToggle');
    if (t) { t.disabled = true; t.setAttribute('aria-disabled', 'true'); }
    var state = $('cqPrefState');
    if (state) state.textContent = '준비 중 — 개편이 끝나면 켤 수 있습니다';
  }

  /* ============================================================
     실행
     ============================================================ */
  function run() {
    if (window.HSECS.blocked) renderNotice(window.HSECS.kind);
    decorateLinks();
    gateWorkspace();
    gateCert();
    /* 목록을 그리는 모듈(js/workspace.js 등)이 뒤늦게 넣는 링크도 한 번 더 잡는다 */
    setTimeout(decorateLinks, 300);
    setTimeout(decorateLinks, 1200);
    setTimeout(decorateLinks, 2600);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})();
