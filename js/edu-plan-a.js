/* ============================================================
   HSE Insight Hub — 안전보건교육 플레이어 A안(포털 라이트)
   ------------------------------------------------------------
   · 매지션2가 확정한 A안 시안의 플레이어를 사이트에 이식한 모듈이다.
     제1교시(채용 시 교육)만 이 플레이어로 열리고, 다른 교시·과정은 기존 플레이어를 쓴다.
   · 음성: assets/audio/hire8/l1/{f|m}-01..17.mp3 (여성 선희 / 남성 인준, 실제 파일 탑재).
     문장 경계는 글자 수 추정이 아니라 합성 단어 경계 오프셋으로 잰 실제 시각이다(데이터 JSON).
   · 화면과 음성은 1:1 — 화면 항목(data-cue)은 나레이션 문장과 같은 순서·같은 내용만 갖는다.
   · 요구사항: 플레이어만 전체화면(100dvh) · 가로보기 강제 토글 · 자동넘김(OX·퀴즈에서 정지) ·
     해설을 끝까지 들은 슬라이드 완료 · 두 목소리 실시간 전환(같은 문장 같은 지점) ·
     현재 문장만 하이라이트/자막 · 화면 밖일 때만 필요한 만큼 부드럽게 스크롤.
   ============================================================ */
(function () {
  'use strict';
  var DATA_URL = 'data/edu/plan-a/hire8-l1.json';
  var ASSET_V = '20261215-plana1';
  var PLAN = null, SLIDES = [];
  var KIND_LABEL = {orient:'학습목표',tech:'기준표',law:'법령',scene:'현장사진',mech1:'위험 메커니즘',mech2:'인적·환경 요인',diagram:'도해',pre:'작업 전',during:'작업 중',after:'작업 후',ppe:'보호구',case1:'중대재해 사례',case2:'중대재해 사례',practice:'비상·판단',objectives:'핵심 정리',quiz:'확인 퀴즈'};
  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
  function $(id){return document.getElementById(id)}
  function assetUrl(u){ if(!u) return u; if(/^https?:/.test(u)) return u; return u + (u.indexOf('?')<0?'?':'&') + 'v=' + ASSET_V; }

  /* ---------- 상태 ---------- */
  var state = {
    idx:0, playing:false, paused:false, chunk:0, chunks:[], cues:[],
    rate:1, voiceIdx:0, voices:[], voiceShort:[], auto:true, utteranceSeq:0, voiceStale:false,
    strict:false, dwell:20, dwellLeft:20, scrolledEnd:false, heard:false,
    quizSel:{}, quizDone:false, quizPass:false, toastTimer:null, dwellTimer:null, rafId:null, lastReveal:-1,
    completed:{}, finished:false, autoTimer:null, lastSeekPct:-1, open:false, bestScore:0
  };
  var RATES=[1,1.25,1.5,1.75];

function tableHtml(head, rows){
  var h='<table class="edu-table"><thead><tr>'+head.map(function(x){return "<th>"+esc(x)+"</th>"}).join("")+"</tr></thead><tbody>";
  h+=rows.map(function(r){
    return '<tr><td class="k" data-h="'+esc(head[0])+'">'+esc(r[0])+'</td><td class="v" data-h="'+esc(head[1]||"")+'">'+esc(r[1])+"</td>"+(head.length>2?'<td class="b" data-h="'+esc(head[2]||"")+'">'+(r[2]?'<span class="edu-basis">'+esc(r[2])+"</span>":"")+"</td>":"")+"</tr>";
  }).join("");
  return h+"</tbody></table>";
}
function listHtml(items, cls){
  return '<ul class="edu-list '+(cls||"")+'">'+items.map(function(x){return "<li>"+esc(x)+"</li>"}).join("")+"</ul>";
}
function lawBox(a){
  var m=/제(\d+)조/.exec(a.cite||"");
  return '<div class="edu-law-box"><div class="cite">'+(m?'<span class="art">제'+m[1]+"조</span>":"")+esc(a.cite)+'</div><p class="txt">'+esc(a.text)+'</p><p class="pt"><b>현장 포인트</b> · '+esc(a.point)+"</p></div>";
}
function caseVisual(kind){
  if(kind==="case1") return figPhoto("assets/edu/plana/case-hotwork.webp",
    "용접면을 내리고 배관을 용접하는 작업자 아래로 불티가 바닥 틈을 지나 아래층 보온재에 떨어지는 교육용 재연 이미지. 화재감시자와 불티 차단막이 없다",
    "실제 사고 사진이 아닌 교육용 재연 이미지입니다. 화재감시자와 불티 차단막이 없는 상태입니다.",0,1920,1280);
  return figPhoto("assets/edu/plana/case-forklift.webp",
    "철강 공장 통로에서 지게차와 보행 작업자가 구분 없는 같은 통로를 쓰는 교육용 재연 이미지. 기둥에 지게차 주의 경고표지가 있다",
    "실제 사고 사진이 아닌 교육용 재연 이미지입니다. 보행로 도색과 펜스 없이 지게차와 같은 통로를 쓰는 상태입니다.",0,1920,1280);
}

/* ---------- 슬라이드별 사진·도해 (같은 이미지 반복 없음) ----------
   사진은 AI 생성 교육용 이미지로 표시하고, 사례는 실제 사고 사진이 아닌 재연 이미지임을 밝힌다.
   도해 속 안전표지는 법정 형태·색채를 따른다: 금지=빨강 원+사선, 경고=노랑 삼각, 지시=파랑 원, 안내=초록 사각. */
function figSvg(inner,label,caption,cue){
  return '<figure class="edu-visual"'+(cue!=null?' data-cue="'+cue+'"':'')+'><svg viewBox="0 0 800 450" role="img" aria-label="'+esc(label)+'" style="background:#EEF3F8">'+inner
  +'</svg><figcaption><span class="tag">도해</span>'+esc(caption)+"</figcaption></figure>";
}
function figPhoto(src,alt,caption,cue,w,h){
  return '<figure class="edu-visual"'+(cue!=null?' data-cue="'+cue+'"':'')+'><img src="'+src+'" alt="'+esc(alt)+'" width="'+(w||1920)+'" height="'+(h||1080)+'" loading="lazy">'
  +'<figcaption><span class="tag">교육용 이미지</span>'+esc(caption)+"</figcaption></figure>";
}
function vBox(x,y,w,h,fill,title,sub,tc){
  return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="16" fill="'+fill+'"/>'
  +'<text x="'+(x+w/2)+'" y="'+(y+h/2-(sub?8:-8))+'" fill="'+(tc||"#fff")+'" font-size="25" font-weight="900" text-anchor="middle">'+title+"</text>"
  +(sub?'<text x="'+(x+w/2)+'" y="'+(y+h/2+26)+'" fill="'+(tc||"#fff")+'" font-size="17" font-weight="700" text-anchor="middle" opacity=".88">'+sub+"</text>":"");
}
function vBox2(x,y,w,h,fill,title,sub1,sub2,tc){
  return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="16" fill="'+fill+'"/>'
  +'<text x="'+(x+w/2)+'" y="'+(y+h/2-26)+'" fill="'+(tc||"#fff")+'" font-size="27" font-weight="900" text-anchor="middle">'+title+"</text>"
  +'<text x="'+(x+w/2)+'" y="'+(y+h/2+12)+'" fill="'+(tc||"#fff")+'" font-size="17" font-weight="700" text-anchor="middle" opacity=".92">'+sub1+"</text>"
  +(sub2?'<text x="'+(x+w/2)+'" y="'+(y+h/2+40)+'" fill="'+(tc||"#fff")+'" font-size="16" font-weight="700" text-anchor="middle" opacity=".85">'+sub2+"</text>":"");
}
function vArrow(x,y){return '<path d="M'+x+' '+y+' h34 m-12 -11 l12 11 l-12 11" stroke="#5B6B82" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'}
function signProhibit(x,y,r,label){
  return '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#fff" stroke="#DC2626" stroke-width="11"/>'
  +'<circle cx="'+x+'" cy="'+(y-r*.38)+'" r="'+(r*.17)+'" fill="#142033"/>'
  +'<path d="M'+x+' '+(y-r*.18)+' v'+(r*.5)+' M'+x+' '+(y+r*.02)+' l'+(-r*.3)+' '+(r*.28)+' M'+x+' '+(y+r*.02)+' l'+(r*.3)+' '+(r*.28)+' M'+x+' '+(y+r*.32)+' l'+(-r*.26)+' '+(r*.4)+' M'+x+' '+(y+r*.32)+' l'+(r*.26)+' '+(r*.4)+'" stroke="#142033" stroke-width="8" stroke-linecap="round" fill="none"/>'
  +'<path d="M'+(x-r*.72)+' '+(y+r*.72)+' L'+(x+r*.72)+' '+(y-r*.72)+'" stroke="#DC2626" stroke-width="11" stroke-linecap="round"/>'
  +'<text x="'+x+'" y="'+(y+r+34)+'" fill="#B91C1C" font-size="21" font-weight="900" text-anchor="middle">'+label+"</text>";
}
function signMandatory(x,y,r,label){
  return '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#2563EB"/>'
  +'<path d="M'+(x-r*.52)+' '+(y+r*.18)+' a'+(r*.52)+' '+(r*.52)+' 0 0 1 '+(r*1.04)+' 0 Z" fill="#fff"/>'
  +'<rect x="'+(x-r*.66)+'" y="'+(y+r*.18)+'" width="'+(r*1.32)+'" height="'+(r*.16)+'" rx="4" fill="#fff"/>'
  +'<text x="'+x+'" y="'+(y+r+34)+'" fill="#1D4ED8" font-size="21" font-weight="900" text-anchor="middle">'+label+"</text>";
}
function signWarning(x,y,size,label){
  return '<path d="M'+x+' '+(y-size)+' L'+(x+size*.92)+' '+(y+size*.72)+' H'+(x-size*.92)+' Z" fill="#FACC15" stroke="#142033" stroke-width="9" stroke-linejoin="round"/>'
  +'<text x="'+x+'" y="'+(y+size*.48)+'" fill="#142033" font-size="'+(size*.95)+'" font-weight="900" text-anchor="middle">!</text>'
  +'<text x="'+x+'" y="'+(y+size+40)+'" fill="#713F12" font-size="21" font-weight="900" text-anchor="middle">'+label+"</text>";
}
function slideVisual(sl){
  switch(sl.kind){
    case "orient": return figSvg(
      '<text x="60" y="96" fill="#0F172A" font-size="34" font-weight="900">법이 요구하는 최소선</text>'
      +'<rect x="60" y="126" width="340" height="26" rx="13" fill="#D9E2EE"/><rect x="60" y="126" width="222" height="26" rx="13" fill="#0B6E8C"/>'
      +'<text x="60" y="202" fill="#5B6B82" font-size="18" font-weight="700">법 조문을 외우는 시간이 아닙니다.</text>'
      +'<text x="60" y="240" fill="#5B6B82" font-size="18" font-weight="700">내 작업의 조문을 찾아 한 문장으로.</text>'
      +'<text x="60" y="274" fill="#0B6E8C" font-size="19" font-weight="900">법령은 최소선 — 위험이 크면 더 강한 조치</text>'
      +vBox(60,290,340,96,"#0F172A","조문 3개 · 숫자 4개","오늘 남길 것")
      +'<rect x="446" y="60" width="294" height="330" rx="18" fill="#fff" stroke="#D9E2EE" stroke-width="2"/>'
      +'<text x="478" y="118" fill="#0F172A" font-size="27" font-weight="900">근로자의 권리와 의무</text>'
      +["멈추고 대피하기","대피 후 보고하기","기록 확인하기"].map(function(t,i){
        var y=178+i*66; return '<circle cx="498" cy="'+(y-7)+'" r="13" fill="#15803D"/><path d="M491 '+(y-7)+' l5 5 l9 -10" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round"/>'
        +'<text x="524" y="'+y+'" fill="#142033" font-size="18" font-weight="700">'+t+"</text>"}).join(""),
      "법이 요구하는 최소선과 근로자의 권리·의무 도해",
      "오늘 주제 — 법이 요구하는 최소선, 그리고 근로자의 권리와 의무입니다.");
    case "tech":
      if(sl.title.indexOf("숫자")>=0) return figSvg(
        vBox2(46,86,164,190,"#0B6E8C","8시간","채용 시","일반 근로자")
        +vBox2(226,86,164,190,"#2563EB","6·12시간","사무·판매 6","그 밖 12 · 매반기")
        +vBox2(406,86,164,190,"#0F172A","16시간","관리감독자","연간")
        +vBox2(586,86,164,190,"#B45309","16시간","특별교육","작업 전 4 + 12")
        +'<text x="400" y="340" fill="#5B6B82" font-size="20" font-weight="700" text-anchor="middle">채용 예외 — 1주 초과~1개월 4시간 · 일용·1주 이하 1시간 · 특별교육 단기·간헐 2시간</text>'
        +'<text x="400" y="386" fill="#0F172A" font-size="23" font-weight="900" text-anchor="middle">숫자보다 먼저, 누구에게 붙는 숫자인지 확인</text>',
        "교육시간 숫자 네 개 도해","숫자 네 개는 누구에게 붙는지까지 함께 외워야 합니다.");
      return figSvg(
        ["대상","시간","내용","방법","기록"].map(function(t,i){
          return vBox(40+i*148,110,132,132,i===4?"#15803D":"#0B6E8C",t,["누구에게","몇 시간","무엇을","어떻게","일시·시간 기록"][i])}).join("")
        +'<text x="400" y="76" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">제29조 교육 — 다섯 가지가 함께 맞아야 인정</text>'
        +'<circle cx="400" cy="348" r="52" fill="#15803D"/><path d="M376 348 l17 17 l32 -36" stroke="#fff" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round"/><text x="400" y="428" fill="#15803D" font-size="20" font-weight="900" text-anchor="middle">교육으로 인정</text>'
        +'<text x="400" y="292" fill="#5B6B82" font-size="19" font-weight="700" text-anchor="middle">별표 4 대상·시간 · 별표 5 제1호 다목 · 법령·일반관리 중심</text>',
        "교육 인정 다섯 요소 도해","대상과 시간만 맞아서는 부족하고 내용과 방법, 기록까지 함께 맞아야 합니다.");
    case "law": return figSvg(
      vBox(46,96,216,210,"#2563EB","제29조","사업주 · 교육 실시")
      +vBox(292,96,216,210,"#0B6E8C","제6조","근로자 · 기준 준수")
      +vBox(538,96,216,210,"#B91C1C","제52조","중지·대피 → 보고")
      +'<text x="154" y="84" fill="#2563EB" font-size="19" font-weight="900" text-anchor="middle">사업주 의무</text>'
      +'<text x="400" y="84" fill="#0B6E8C" font-size="19" font-weight="900" text-anchor="middle">근로자 의무</text>'
      +'<text x="646" y="84" fill="#B91C1C" font-size="19" font-weight="900" text-anchor="middle">근로자 권리 + 보고 의무</text>'
      +'<text x="400" y="48" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">권리와 의무는 한 쌍으로 움직인다</text>'
      +'<text x="400" y="366" fill="#5B6B82" font-size="20" font-weight="700" text-anchor="middle">중지·대피는 권리, 관리감독자에게 보고하는 것은 의무</text>',
      "조문 세 개 연결 도해","제29조 교육 의무, 제6조 근로자 의무, 제52조 작업중지 권리입니다.");
    case "mech1": return figSvg(
      [0,1,2].map(function(i){
        var x=120+i*190, labels=["교육 공백","허가 공백","기록 공백"];
        return '<rect x="'+x+'" y="70" width="130" height="300" rx="16" fill="'+["#0B6E8C","#2563EB","#5B6B82"][i]+'"/>'
        +'<text x="'+(x+65)+'" y="128" fill="#fff" font-size="18" font-weight="900" text-anchor="middle">'+["위험을 모름","통제 없음","입증 불가"][i]+"</text>"
        +'<circle cx="'+(x+65)+'" cy="220" r="42" fill="#EEF3F8"/>'
        +'<text x="'+(x+65)+'" y="416" fill="#0F172A" font-size="22" font-weight="900" text-anchor="middle">'+labels[i]+"</text>"}).join("")
      +'<path d="M60 220 H720" stroke="#DC2626" stroke-width="7" stroke-dasharray="16 12" stroke-linecap="round"/>'
      +'<path d="M712 204 l22 16 l-22 16" stroke="#DC2626" stroke-width="7" fill="none" stroke-linecap="round"/>'
      +'<text x="66" y="196" fill="#B91C1C" font-size="21" font-weight="900">위험</text>'
      +'<text x="400" y="44" fill="#0F172A" font-size="27" font-weight="900" text-anchor="middle">세 공백의 구멍이 겹치면 사고로 이어진다</text>',
      "의무 공백 세 갈래 도해","교육과 허가와 기록은 한 묶음으로 확인해야 합니다.");
    case "mech2": return figSvg(
      '<rect x="56" y="86" width="250" height="250" rx="16" fill="#fff" stroke="#D9E2EE" stroke-width="2"/>'
      +'<text x="181" y="140" fill="#0F172A" font-size="26" font-weight="900" text-anchor="middle">서명 · 결재</text>'
      +[0,1,2].map(function(i){return '<rect x="92" y="'+(172+i*44)+'" width="178" height="14" rx="7" fill="#D9E2EE"/>'}).join("")
      +'<path d="M104 318 q40 -26 76 0 q36 24 78 -4" stroke="#2563EB" stroke-width="5" fill="none" stroke-linecap="round"/>'
      +'<path d="M330 211 h110" stroke="#B45309" stroke-width="7" stroke-dasharray="14 11" stroke-linecap="round"/>'
      +'<text x="385" y="182" fill="#B45309" font-size="22" font-weight="900" text-anchor="middle">이어졌는가?</text>'
      +vBox(466,86,278,250,"#0B6E8C","현장 행동","보호구 착용 · 절차 · 보고")
      +signMandatory(605,290,32,"")
      +["신규자 눈치","납기·인력 압박","허가서 사본 없음"].map(function(t2,i){
        var x=56+i*234; return '<rect x="'+x+'" y="362" width="220" height="48" rx="12" fill="#fff" stroke="#D9E2EE" stroke-width="2"/>'
        +'<text x="'+(x+110)+'" y="393" fill="#0F172A" font-size="19" font-weight="900" text-anchor="middle">'+t2+"</text>"}).join(""),
      "서명과 현장 행동의 간격 도해","서명과 결재가 실제 현장 행동으로 이어졌는지 확인하세요.");
    case "diagram": return figSvg(
      vBox2(56,120,196,180,"#0B6E8C","작업 전","교육 이수 · 허가","작업 전 안전회의")
      +vBox2(302,120,196,180,"#B45309","작업 중","허가 범위 확인","이상 징후면 멈춤")
      +vBox2(548,120,196,180,"#15803D","작업 후","잔류 에너지 확인","복구 · 기록 인계")
      +vArrow(252,204)+vArrow(498,204)
      +'<text x="400" y="76" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">단계마다 법정 의무가 있다</text>'
      +'<text x="400" y="366" fill="#5B6B82" font-size="20" font-weight="700" text-anchor="middle">한 단계가 비면 다음 단계의 판단 근거가 사라진다</text>',
      "작업 전·중·후 의무 지도 도해","작업 전과 작업 중, 작업 후로 법정 의무를 배치한 도해입니다.",0);
    case "during": return figSvg(
      '<circle cx="190" cy="170" r="86" fill="#15803D"/><text x="190" y="162" fill="#fff" font-size="34" font-weight="900" text-anchor="middle">계속</text>'
      +'<text x="190" y="202" fill="#fff" font-size="19" font-weight="700" text-anchor="middle">기준 안일 때만</text>'
      +'<circle cx="610" cy="170" r="86" fill="#DC2626"/><text x="610" y="162" fill="#fff" font-size="34" font-weight="900" text-anchor="middle">멈춤</text>'
      +'<text x="610" y="202" fill="#fff" font-size="19" font-weight="700" text-anchor="middle">하나라도 벗어나면</text>'
      +signWarning(400,168,62,"이상 징후")
      +signProhibit(250,336,42,"허가 범위 밖 작업 금지")
      +signMandatory(550,336,42,"보호구 착용")
      +'<text x="400" y="442" fill="#0F172A" font-size="19" font-weight="900" text-anchor="middle">감시자·신호수 겸직 금지 · 새 인력은 교육과 안전회의를 다시</text>'
      +'<text x="400" y="60" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">계속할 근거가 없으면 멈춘다</text>',
      "작업 중 계속과 멈춤 판단 도해","기준 안이면 계속하고, 하나라도 벗어나면 멈춥니다.");
    case "after": return figSvg(
      '<circle cx="180" cy="196" r="104" fill="#fff" stroke="#D9E2EE" stroke-width="3"/>'
      +'<path d="M104 252 a92 92 0 0 1 152 0" stroke="#15803D" stroke-width="16" fill="none" stroke-linecap="round"/>'
      +'<path d="M180 196 L126 238" stroke="#0F172A" stroke-width="8" stroke-linecap="round"/><circle cx="180" cy="196" r="12" fill="#0F172A"/>'
      +'<text x="96" y="238" fill="#15803D" font-size="22" font-weight="900" text-anchor="middle">0</text>'
      +'<text x="180" y="344" fill="#0F172A" font-size="26" font-weight="900" text-anchor="middle">압력 0 · 무전압 확인</text>'
      +'<text x="180" y="382" fill="#B91C1C" font-size="19" font-weight="900" text-anchor="middle">확인 전에는 접근 금지</text>'
      +vBox(356,86,388,92,"#0B6E8C","방호장치 복구","덮개 · 난간 · 인터록")
      +vBox(356,202,388,92,"#2563EB","정리 · 통로 확보","공구 · 자재 회수")
      +vBox(356,318,388,92,"#15803D","기록 · 인계","측정값 · 미완료 · 위험 구역")
      +'<text x="180" y="66" fill="#0F172A" font-size="26" font-weight="900" text-anchor="middle">잔류 에너지 확인</text>',
      "작업 후 잔류 에너지와 복구 도해","기록과 인계까지 끝나야 작업이 끝난 것입니다.");
    case "practice": return figSvg(
      vBox(40,130,168,170,"#B91C1C","사람","중지 · 대피 · 구조")
      +vBox(232,130,168,170,"#B45309","확산","화재 · 누출 차단")
      +vBox(424,130,168,170,"#15803D","알리고","119 신고 · 보고")
      +vBox(616,130,144,170,"#0F172A","남긴다","현장 보존 · 기록")
      +vArrow(208,208)+vArrow(400,208)+vArrow(592,208)
      +'<text x="400" y="356" fill="#0F172A" font-size="20" font-weight="900" text-anchor="middle">부상자 구조는 2차 위험을 확인한 뒤에 합니다</text>'
      +'<text x="400" y="396" fill="#5B6B82" font-size="19" font-weight="700" text-anchor="middle">중대재해 보고는 제54조, 재해 기록은 제57조입니다</text>'
      +'<text x="400" y="80" fill="#0F172A" font-size="29" font-weight="900" text-anchor="middle">비상조치는 순서가 생명입니다</text>',
      "비상조치 순서 도해","중지·대피, 확산 차단과 119 신고, 보고, 현장 보존과 기록 순서입니다.");
    case "objectives": return figSvg(
      vBox(56,110,216,220,"#0B6E8C","교육일지","일시 · 시간 · 서명")
      +vBox(292,110,216,220,"#2563EB","현장 허가서","게시 · 확인 서명")
      +vBox(528,110,216,220,"#B91C1C","중지 후 보고","관리감독자에게 즉시")
      +[164,400,636].map(function(x){return '<circle cx="'+x+'" cy="268" r="26" fill="#fff"/><path d="M'+(x-12)+' 268 l8 8 l16 -18" stroke="#15803D" stroke-width="6" fill="none" stroke-linecap="round"/>'}).join("")
      +'<text x="400" y="66" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">오늘 남길 것 세 가지</text>'
      +'<text x="400" y="390" fill="#5B6B82" font-size="20" font-weight="700" text-anchor="middle">퇴근 전에 내 작업의 조문 하나를 한 문장으로 적어 보세요</text>',
      "오늘 남길 것 세 가지 도해","교육일지, 현장 허가서, 중지 후 보고가 오늘 남길 세 가지입니다.");
    case "quiz": return figSvg(
      vBox2(56,120,196,180,"#0F172A","떠올릴 것","교육시간 · 중지 보호","교육 이행 입증 자료")
      +vBox2(302,120,196,180,"#2563EB","사례 문항","법원이 지적한","원인")
      +vBox2(548,120,196,180,"#0B6E8C","채점 뒤","틀린 문항 해설","근거 조문 확인")
      +vArrow(252,204)+vArrow(498,204)
      +'<text x="400" y="76" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">외운 문장이 아니라 상황 판단</text>'
      +'<text x="400" y="366" fill="#B45309" font-size="23" font-weight="900" text-anchor="middle">4문항 중 3문항 이상이면 이수 · 자동넘김은 여기서 멈춤</text>',
      "퀴즈 판단 도해","외운 문장을 고르는 문제가 아니라 상황 판단을 묻습니다.");
    default: return "";
  }
}

/* ---------- 해설 문장 ↔ 화면 1:1 큐 ----------
   각 슬라이드의 화면 항목(state.cues)은 나레이션 문장과 같은 순서·같은 내용으로만 구성한다.
   state.cues[j]는 j번째 문장이 말하는 항목이며, 재생 중 그 문장에서 data-cue="j" 항목만
   하이라이트된다. 화면에 없는 내용은 음성이 말하지 않고, 음성에 없는 내용은 화면에 두지 않는다. */
function cueCards(idx){
  var list = state.cues || [];
  return '<h3 class="edu-sec-h">해설 순서</h3><div class="edu-detail edu-cues">'
    + list.map(function(c,i){
        return '<div class="card cue-card" data-cue="'+i+'"><span class="cn">'+(i+1)+'</span><div><h4>'+esc(c[0])+'</h4><p>'+esc(c[1])+'</p></div></div>';
      }).join("") + "</div>";
}

function slideBody(sl){
  var b=sl.board||{}, h="";
  h+=slideVisual(sl);
  if(sl.kind==="scene")
    h+=figPhoto("assets/edu/plana/scene-orientation.webp","강사가 안전보건표지 보드 앞에서 설명하고 신규 채용자 한 명이 손을 들어 질문하는 첫날 안전보건교육 장면. 책상에 안전모·보안경·장갑과 교육일지가 있다","첫날 안전보건교육 장면입니다. 교육 뒤에 무엇이 남았는지를 봅니다.",0,2048,1152);
  if(sl.kind==="pre")
    h+=figPhoto("assets/edu/plana/pre-work-permit.webp","작업 전 안전회의에서 작업허가서에 서명하고 잠금·표지된 밸브를 확인하는 한국인 작업자들. 화이트보드에 작업 전 안전회의 점검 항목이 적혀 있다","작업허가서에 서명하고 잠금·표지된 밸브를 확인하는 작업 전 장면입니다.",0,2048,1152);
  if(sl.kind==="ppe")
    h+=figPhoto("assets/edu/plana/ppe-check.webp","안전모 턱끈과 보안경, 호흡보호구를 착용한 한국인 작업자가 가스측정기 수치를 확인하고 관리감독자가 가리키는 장면. 벽에 안전모 착용과 보안경 착용 지시표지가 있다","사진에서 확인할 것 — 안전모 턱끈·보안경·호흡보호구 밀착과 가스측정기 수치입니다.",0,1920,1280);
  if(sl.kind==="case1"||sl.kind==="case2") h+=caseVisual(sl.kind);
  h+=cueCards(state.idx);
  if(sl.kind==="diagram"){
    h+='<div data-cue="6,7"><h3 class="edu-sec-h">숫자 표</h3>'
      +tableHtml(["항목","기준·수치"],[["채용 시 교육","8시간"],["정기교육","6시간과 12시간"],["특별교육","16시간"]])
      +"</div>";
  }
  if(sl.kind==="practice"){
    h+='<h3 class="edu-sec-h">OX 판단 연습</h3><div class="edu-ox">'+b.ox.map(function(o,i){
      return '<div class="card" data-cue="7" data-ox="'+i+'"><p class="q">Q'+(i+1)+". "+esc(o.q)+'</p><div class="btns"><button data-ox-btn="true" aria-label="맞다">O</button><button data-ox-btn="false" aria-label="틀리다">X</button></div><p class="x"><b>'+(o.a?"정답 O":"정답 X")+"</b> · "+esc(o.x)+"</p></div>";
    }).join("")+"</div>";
  }
  if(sl.kind==="quiz"){
    h+='<p class="edu-note" data-cue="0,1" style="margin-top:18px"><b>'+esc(b.pass_rule)+"</b></p>";
    h+=b.quiz.map(function(q,qi){
      return '<div class="edu-quiz-q" data-cue="'+(qi<3?3:4)+'"><div class="qh"><span class="qn">'+(qi+1)+'</span><p class="qt">'+esc(q.q)+'</p></div><div class="edu-opts">'
      +q.o.map(function(o,oi){return '<button class="edu-opt" data-q="'+qi+'" data-o="'+oi+'"><span class="mk">'+(oi+1)+"</span><span>"+esc(o)+"</span></button>"}).join("")
      +'</div><p class="edu-quiz-x" id="pa-qx'+qi+'"><b>해설</b> · '+esc(q.x)+"</p></div>";
    }).join("");
    h+='<div class="edu-quiz-foot"><button class="edu-btn" id="pa-btnQuizSubmit" disabled>채점하기</button><span class="edu-result" id="pa-quizResult"></span><button class="edu-btn ghost" id="pa-btnQuizRetry" style="display:none">다시 풀기</button></div>';
  }
  return h;
}
function renderSlide(){
  var sl=SLIDES[state.idx], b=sl.board||{};
  stopTts(false);
  state.cues = sl.cues || [];
  state.dwellLeft=state.dwell; state.scrolledEnd=false; state.heard=!!state.completed[state.idx]; state.finished=false;
  var kindCls = (sl.kind==="case1"||sl.kind==="case2")?" warn":(sl.kind==="law"?" law":"");
  $("pa-slideInner").innerHTML =
    '<div class="edu-kicker"><span class="edu-kind'+kindCls+'">'+esc(KIND_LABEL[sl.kind]||sl.kind)+'</span>'
    +'<span class="no">제1교시 · 슬라이드 '+(state.idx+1)+" / "+SLIDES.length+'</span>'
    +'<span class="gate" id="pa-pTimer"></span></div>'
    +'<p class="edu-key-lab">남길 한 줄</p><h2 class="edu-key">'+esc(sl.key||b.key||sl.title)+"</h2>"
    +'<h3 class="edu-title">'+esc(sl.title)+"</h3>"
    + slideBody(sl);
  $("pa-pBody").scrollTop=0;
  $("pa-pSlideNo").textContent=(state.idx+1)+"/"+SLIDES.length;
  $("pa-pCourseBar").style.width=Math.round((state.idx+1)/SLIDES.length*100)+"%";
  var dots=$("pa-pDots").children;
  for(var i=0;i<dots.length;i++){dots[i].className=i<state.idx?"done":(i===state.idx?"cur":"")}
  $("pa-btnPrevSlide").disabled = state.idx===0;
  var sideBtns=document.querySelectorAll("#pa-sideSlides button");
  sideBtns.forEach(function(b,i){
    b.className=i===state.idx?"cur":(i<state.idx?"done":"");
  });
  if($("pa-sideProgTxt")) $("pa-sideProgTxt").textContent=(state.idx+1)+" / "+SLIDES.length+"장";
  if($("pa-sideProgBar")) $("pa-sideProgBar").style.width=Math.round((state.idx+1)/SLIDES.length*100)+"%";
  setCaptionIdle();
  bindSlideEvents();
  updateGate();
  startDwell();
  checkScrollEnd();
}
function bindSlideEvents(){
  var rm=$("pa-roadMore");
  if(rm) rm.onclick=function(){
    var open=rm.getAttribute("aria-expanded")==="true";
    var items=document.querySelectorAll("#pa-roadList li");
    items.forEach(function(li,i){ if(i>=6) li.classList.toggle("hide",open) });
    rm.setAttribute("aria-expanded",String(!open));
    rm.textContent=open?"15단계 전체 보기 ▾":"접기 ▴";
    checkScrollEnd();
  };
  document.querySelectorAll("[data-ox-btn]").forEach(function(btn){
    btn.onclick=function(){
      var card=btn.closest("[data-ox]"), qi=+card.getAttribute("data-ox");
      var correct=SLIDES[state.idx].board.ox[qi].a, mine=btn.getAttribute("data-ox-btn")==="true";
      card.querySelectorAll("[data-ox-btn]").forEach(function(x){x.className=""});
      btn.className = mine===correct ? "sel-ok" : "sel-ng";
      card.classList.add("answered");
      toast(mine===correct?"맞았습니다. 해설까지 확인하세요.":"틀렸습니다. 해설을 읽어 보세요.");
    };
  });
  document.querySelectorAll(".edu-opt").forEach(function(btn){
    btn.onclick=function(){
      if(state.quizDone) return;
      var q=+btn.getAttribute("data-q"), o=+btn.getAttribute("data-o");
      state.quizSel[q]=o;
      document.querySelectorAll('.edu-opt[data-q="'+q+'"]').forEach(function(x){x.classList.toggle("sel",+x.getAttribute("data-o")===o)});
      $("pa-btnQuizSubmit").disabled = Object.keys(state.quizSel).length < SLIDES[state.idx].board.quiz.length;
    };
  });
  var sub=$("pa-btnQuizSubmit");
  if(sub) sub.onclick=submitQuiz;
  var ret=$("pa-btnQuizRetry");
  if(ret) ret.onclick=function(){ state.quizSel={}; state.quizDone=false; state.quizPass=false; renderSlide(); };
}
function submitQuiz(){
  var quiz=SLIDES[state.idx].board.quiz, score=0;
  quiz.forEach(function(q,qi){
    var mine=state.quizSel[qi];
    if(mine===q.a) score++;
    document.querySelectorAll('.edu-opt[data-q="'+qi+'"]').forEach(function(x){
      var o=+x.getAttribute("data-o");
      x.classList.remove("sel");
      if(o===q.a) x.classList.add("ok");
      else if(o===mine) x.classList.add("ng");
    });
    $("pa-qx"+qi).classList.add("show");
  });
  state.quizDone=true; state.quizPass=score>=3;
  var r=$("pa-quizResult");
  r.textContent=score+" / 4 정답 — "+(state.quizPass?"합격, 교시 완료":"3문항 이상이면 이수입니다");
  r.className="edu-result "+(state.quizPass?"pass":"fail");
  $("pa-btnQuizSubmit").style.display="none";
  $("pa-btnQuizRetry").style.display="";
  reportQuiz(score, state.quizPass);
  toast(state.quizPass?"합격했습니다. 다음 버튼으로 교시를 완료하세요.":"해설을 읽고 다시 풀어 보세요.");
  updateGate();
}

/* ---------- 게이트 ---------- */
function gateOk(){
  if(!state.strict) return true;
  if(SLIDES[state.idx].kind==="quiz") return state.quizPass;
  if(state.completed[state.idx]) return true; /* 해설을 끝까지 들은 슬라이드는 완료 */
  return state.dwellLeft<=0 && state.scrolledEnd;
}
function gateReason(){
  if(!state.strict) return "";
  if(SLIDES[state.idx].kind==="quiz") return state.quizPass?"":"퀴즈 합격 필요";
  if(state.completed[state.idx]) return "";
  var parts=[];
  if(state.dwellLeft>0) parts.push(state.dwellLeft+"초 더");
  if(!state.scrolledEnd) parts.push("끝까지 스크롤");
  return parts.join(" · ");
}
function updateGate(){
  var chip=$("pa-pTimer"), ok=gateOk();
  if(chip){
    chip.textContent = !state.strict ? "해설 들으면 완료" : ok ? "✓ 통과 가능" : "⏱ "+gateReason();
    chip.className="gate"+(ok&&state.strict?" ok":"");
  }
  var next=$("pa-btnNextSlide");
  next.disabled=!ok;
  $("pa-btnNextLabel").textContent = state.idx===SLIDES.length-1 ? (window.innerWidth<=600?"완료":"교시 완료") : "다음";
  $("pa-nextReason").textContent = ok?"":gateReason();
}
function startDwell(){
  clearInterval(state.dwellTimer);
  if(!state.strict) return;
  state.dwellTimer=setInterval(function(){
    if(state.dwellLeft>0){state.dwellLeft--; updateGate();}
    else clearInterval(state.dwellTimer);
  },1000);
}
function checkScrollEnd(){
  var el=$("pa-pBody");
  state.scrolledEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  updateGate();
}
$("pa-pBody").addEventListener("scroll",checkScrollEnd,{passive:true});
window.addEventListener("resize",checkScrollEnd);

/* ---------- 자막·TTS ---------- */
function splitChunks(text){
  var parts=text.match(/[^.!?…]+[.!?…]?/g)||[text];
  return parts.map(function(s){return s.trim()}).filter(Boolean);
}
function setCaptionIdle(){
  state.chunks=splitChunks(SLIDES[state.idx].narration||"");
  state.chunk=0;
  $("pa-pCapText").innerHTML='<span class="dim">강사 해설</span> · '+(state.auto
    ? state.voiceShort[state.voiceIdx]+' 강사 해설이 자동 재생되고, 끝나면 다음 장으로 넘어갑니다.'
    : '재생을 누르면 '+state.voiceShort[state.voiceIdx]+' 강사 해설이 나옵니다.');
  $("pa-pCapCount").textContent=state.chunks.length+"문장";
  $("pa-pSeekFill").style.width="0%";
  $("pa-pSeek").setAttribute("aria-valuenow","0");
  setPlayIcon();
}
function toast(msg){
  var cap=$("pa-pCapText"), prev=cap.innerHTML, prevCount=$("pa-pCapCount").textContent;
  cap.innerHTML='<span class="hl">안내</span> · '+esc(msg);
  clearTimeout(state.toastTimer);
  state.toastTimer=setTimeout(function(){
    if(state.playing&&!state.paused) showChunk(state.chunk);
    else { cap.innerHTML=prev; $("pa-pCapCount").textContent=prevCount; }
  },2600);
}
function cueTopIn(el,box){
  /* 회전·축소된 가로보기에서도 맞는 레이아웃 좌표로 스크롤 컨테이너 안 위치를 잰다 */
  var y=0,n=el;
  while(n){ y+=n.offsetTop||0; n=n.offsetParent; }
  var by=0,b=box;
  while(b){ by+=b.offsetTop||0; b=b.offsetParent; }
  return y-by;
}
function updateCue(i){
  /* 하이라이트는 CSS로 짧게 페이드. 스크롤은 재생 중 현재 항목이 화면 밖일 때만,
     보이는 데 필요한 만큼만 부드럽게 움직인다(가운데로 끌어오지 않는다). */
  var items=document.querySelectorAll("#pa-slideInner [data-cue]"), cur=[];
  items.forEach(function(el){
    var cues=el.getAttribute("data-cue").split(",").map(Number);
    var on=cues.indexOf(i)>=0;
    el.classList.toggle("cur",on);
    if(on) cur.push(el);
  });
  if(!cur.length||!state.playing||state.paused) return;
  var box=$("pa-pBody"), viewH=box.clientHeight, top=box.scrollTop, margin=20;
  if(viewH<=0) return;
  var best=null;
  cur.forEach(function(el){
    var elTop=cueTopIn(el,box), elH=el.offsetHeight||0, elBot=elTop+elH, delta=0;
    if(elTop<top+margin) delta=elTop-margin-top;
    else if(elBot>top+viewH-margin)
      delta=(elH>viewH-margin*2)?(elTop-margin-top):(elBot-(top+viewH-margin));
    if(best===null||Math.abs(delta)<Math.abs(best)) best=delta;
  });
  if(!best||Math.abs(best)<2) return;
  var reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  box.scrollTo({top:Math.max(0,top+best),behavior:reduce?"auto":"smooth"});
}
function showChunk(i){
  state.chunk=i;
  var cur=state.chunks[i]||"";
  $("pa-pCapText").innerHTML='<span class="hl">'+esc(cur)+"</span>";
  $("pa-pCapCount").textContent=(i+1)+" / "+state.chunks.length;
  var times=audioTimes(), total=times[times.length-1]||1;
  var pct=Math.round((times[i]||0)/total*100);
  state.lastSeekPct=pct;
  $("pa-pSeekFill").style.width=pct+"%";
  $("pa-pSeek").setAttribute("aria-valuenow",String(pct));
  updateCue(i);
  document.querySelectorAll("#pa-sheetContent .cs").forEach(function(el,j){el.classList.toggle("on",j===i)});
}
function setPlayIcon(){
  $("pa-btnTts").innerHTML = state.playing && !state.paused
    ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
  $("pa-btnTts").setAttribute("aria-pressed",String(state.playing&&!state.paused));
  $("pa-btnTts").setAttribute("aria-label",state.playing&&!state.paused?"강사 해설 일시정지":"강사 해설 음성 재생");
}
/* 실제 음성 파일 재생: assets/audio/{f|m}-{슬라이드}.mp3 (여성·남성 부드러운 중간톤, 확장 해설 17장 탑재)
   문장 경계는 글자 수 추정이 아니라 파일별 실제 쉼 구간을 측정해 맞춘 값(초)이다.
   각 배열은 [문장1 시작, 문장2 시작, …, 파일 끝]이며, 음성을 교체하면 다시 측정해야 한다. */
var pAudio=$("pa-pAudio");
function audioKey(){ return (state.voiceIdx===0?"f":"m")+"-"+state.idx; }
function audioSrc(){ var n=(state.idx+1)<10?"0"+(state.idx+1):String(state.idx+1); var dir=(PLAN&&PLAN.audio&&PLAN.audio.dir)||"assets/audio/hire8/l1"; return dir+"/"+(state.voiceIdx===0?"f":"m")+"-"+n+".mp3"; }
function audioTimes(){ var sl=SLIDES[state.idx]||{}; var t=(sl.audio||{})[state.voiceIdx===0?"f":"m"]; return t&&t.length?t:[0,1]; }
function chunkAtTime(sec){
  var t=audioTimes(),i=0;
  for(var j=0;j<state.chunks.length;j++){ if(sec>=t[j]-0.05) i=j; }
  return i;
}
function syncFromAudio(){
  if(!state.playing) return;
  var t=audioTimes(), total=t[t.length-1]||pAudio.duration||1, now=pAudio.currentTime||0;
  var i=chunkAtTime(now);
  if(i!==state.chunk) showChunk(i);
  var pct=Math.round(now/total*100);
  if(pct!==state.lastSeekPct){
    state.lastSeekPct=pct;
    $("pa-pSeekFill").style.width=pct+"%";
    $("pa-pSeek").setAttribute("aria-valuenow",String(pct));
  }
}
function startSyncLoop(){
  if(state.rafId) return;
  var tick=function(){
    state.rafId=null;
    if(!state.playing||state.paused) return;
    syncFromAudio();
    state.rafId=requestAnimationFrame(tick);
  };
  state.rafId=requestAnimationFrame(tick);
}
function stopSyncLoop(){
  if(state.rafId) cancelAnimationFrame(state.rafId);
  state.rafId=null;
}
function ensureAudio(){
  if(pAudio.getAttribute("data-key")!==audioKey()){
    pAudio.setAttribute("data-key",audioKey());
    pAudio.src=audioSrc();
    pAudio.load();
  }
  pAudio.playbackRate=state.rate;
}
function playAudio(){
  pAudio.playbackRate=state.rate;
  startSyncLoop();
  var pr=pAudio.play();
  if(pr&&pr.catch) pr.catch(function(){
    state.playing=false; state.paused=false; setPlayIcon();
    toast("음성 재생이 막혔습니다. 재생 버튼을 다시 눌러 주세요.");
  });
}
function seekAudioTime(sec){
  var apply=function(){ try{ pAudio.currentTime=Math.max(0,sec); }catch(e){} };
  if(pAudio.readyState>=1) apply();
  else pAudio.addEventListener("loadedmetadata",apply,{once:true});
}
pAudio.addEventListener("timeupdate",syncFromAudio);
pAudio.addEventListener("seeked",syncFromAudio);
pAudio.addEventListener("ended",function(){ if(state.playing) finishTts(); });
pAudio.addEventListener("error",function(){
  if(!pAudio.getAttribute("data-key")) return;
  state.playing=false; state.paused=false; setPlayIcon();
  toast("음성 파일을 불러오지 못했습니다. 연결을 확인하고 다시 눌러 주세요.");
});
function updateVoiceUi(){
  var who=$("pa-pCapWho"); if(who) who.textContent=state.voiceShort[state.voiceIdx]+" 강사";
  optChipText();
}
function speakChunk(i){
  if(i>=state.chunks.length){ finishTts(); return; }
  showChunk(i);
  ensureAudio();
  seekAudioTime((audioTimes()[i]||0)+0.02);
  playAudio();
}
function switchVoice(nextIdx){
  if(nextIdx===state.voiceIdx) return false;
  var wasPlaying=state.playing&&!state.paused;
  var oldT=audioTimes(), ci=state.chunk;
  var offset=0;
  if(pAudio.getAttribute("data-key")&&oldT[ci+1]>oldT[ci])
    offset=Math.min(1,Math.max(0,(pAudio.currentTime-oldT[ci])/(oldT[ci+1]-oldT[ci])));
  state.voiceIdx=nextIdx;
  updateVoiceUi();
  if(state.playing||pAudio.getAttribute("data-key")){
    ensureAudio();
    var newT=audioTimes();
    seekAudioTime(newT[ci]+offset*(newT[ci+1]-newT[ci]));
    if(wasPlaying) playAudio();
    showChunk(state.chunk);
    if(state.paused) $("pa-pCapCount").textContent="일시정지 · "+(state.chunk+1)+" / "+state.chunks.length;
  }else if(state.chunk>0||$("pa-pCapText").querySelector(".hl")){
    showChunk(state.chunk);
  }
  return true;
}
function startTts(from){
  clearTimeout(state.autoTimer); state.autoTimer=null;
  state.playing=true; state.paused=false; state.heard=true; state.finished=false;
  $("pa-slideInner").classList.add("playing");
  setPlayIcon();
  speakChunk(from||0);
}
function stopTts(resetCaption){
  clearTimeout(state.autoTimer); state.autoTimer=null;
  state.playing=false; state.paused=false; state.voiceStale=false; state.utteranceSeq++;
  stopSyncLoop(); state.lastReveal=-1;
  if(pAudio) pAudio.pause();
  clearTimeout(state.fallbackTimer);
  var si=$("pa-slideInner"); if(si) si.classList.remove("playing");
  document.querySelectorAll("#pa-slideInner [data-cue]").forEach(function(el){el.classList.remove("in","cur")});
  setPlayIcon();
  if(resetCaption) setCaptionIdle();
}
function scheduleAutoNext(){
  clearTimeout(state.autoTimer); state.autoTimer=null;
  if(!state.auto || state.playing || !state.finished) return;
  if(SLIDES[state.idx].kind==="quiz" || SLIDES[state.idx].kind==="practice" || state.idx>=SLIDES.length-1) return; /* 퀴즈·OX 판단 연습에서는 멈춤 */
  var from=state.idx;
  state.autoTimer=setTimeout(function(){
    state.autoTimer=null;
    if(state.auto && state.idx===from && !state.playing) goSlide(from+1,true);
  },900);
}
function finishTts(){
  var kind=SLIDES[state.idx].kind;
  stopTts(false);
  state.finished=true;
  state.completed[state.idx]=true; /* 끝까지 들으면 게이트 통과(퀴즈는 합격이 별도 조건) */
  reportSlideDone(state.idx);
  updateGate();
  $("pa-pSeekFill").style.width="100%";
  $("pa-pSeek").setAttribute("aria-valuenow","100");
  if(kind==="quiz"||kind==="practice"){
    $("pa-pCapText").innerHTML='<span class="hl">해설 완료</span> <span class="dim">· 자동넘김은 여기서 멈춥니다. '+(kind==="quiz"?"퀴즈를 풀고 채점하세요.":"OX 문항을 풀어 보세요.")+"</span>";
    return;
  }
  if(state.idx>=SLIDES.length-1){
    $("pa-pCapText").innerHTML='<span class="hl">해설 완료</span> <span class="dim">· 마지막 슬라이드입니다.</span>';
    return;
  }
  if(state.auto){
    $("pa-pCapText").innerHTML='<span class="hl">해설 완료</span> <span class="dim">· 잠시 뒤 다음 슬라이드로 넘어가 이어서 재생됩니다.</span>';
    scheduleAutoNext();
  }else{
    $("pa-pCapText").innerHTML='<span class="hl">해설 완료</span> <span class="dim">· 다음 버튼을 누르면 다음 슬라이드로 이동합니다. 대본 버튼으로 전문을 다시 볼 수 있습니다.</span>';
  }
}
$("pa-btnTts").onclick=function(){
  if(!state.playing){ startTts(state.finished?0:state.chunk); return; }
  if(state.paused){
    state.paused=false; setPlayIcon();
    ensureAudio(); playAudio();
  }else{
    state.paused=true; setPlayIcon();
    stopSyncLoop();
    pAudio.pause();
    $("pa-pCapCount").textContent="일시정지 · "+(state.chunk+1)+" / "+state.chunks.length;
  }
};
$("pa-pSeek").addEventListener("click",function(e){
  var r=this.getBoundingClientRect(), ratio=Math.min(1,Math.max(0,(e.clientX-r.left)/r.width));
  var times=audioTimes(), sec=ratio*(times[times.length-1]||0), i=chunkAtTime(sec);
  state.finished=false;
  if(state.playing){ state.paused=false; setPlayIcon(); ensureAudio(); seekAudioTime(sec); showChunk(i); playAudio(); }
  else { showChunk(i); ensureAudio(); seekAudioTime(sec); toast("해설 "+(i+1)+"번째 문장부터 재생할 수 있습니다."); }
});

/* ---------- 이동 ---------- */
function goSlide(i,autoplay){
  if(i<0||i>=SLIDES.length) return;
  var wasPlaying=state.playing&&!state.paused;
  clearTimeout(state.autoTimer); state.autoTimer=null;
  state.idx=i; renderSlide();
  if(autoplay||wasPlaying) startTts(0);
}
$("pa-btnPrevSlide").onclick=function(){ goSlide(state.idx-1) };
$("pa-btnNextSlide").onclick=function(){
  if(state.idx===SLIDES.length-1){
    if(!state.quizPass && SLIDES[state.idx].kind==="quiz"){ toast("퀴즈 3문항 이상 정답이면 교시가 완료됩니다."); return; }
    completeLesson();
    return;
  }
  goSlide(state.idx+1,state.auto);
};
document.addEventListener("keydown",function(e){
  if(!state.open) return;
  if($("pa-sheetWrap").classList.contains("open")){ if(e.key==="Escape") closeSheet(); return; }
  if(e.key==="Escape"&&fsOn){ exitFs(); return; }
  if(e.key==="ArrowRight"&&gateOk()) $("pa-btnNextSlide").click();
  if(e.key==="ArrowLeft") goSlide(state.idx-1);
});
/* ---------- 전체화면 교육 모드 · 가로보기 강제 토글 ----------
   전체화면: 사파리(webkit 접두사)·갤럭시 크롬/삼성 인터넷(requestFullscreen) API를 모두 시도하고,
   iPhone Safari처럼 미지원이거나 iframe 권한으로 거부되면 CSS 고정 포지션(실제 보이는 높이)으로 대체한다.
   가로보기: orientation 미디어쿼리만으로 켜지 않고 body.edu-land 클래스 토글로 강제 활성화한다. */
var fsOn=false, fsNative=false, fsSavedW=null, fsKeepCss=false; /* fsKeepCss: 회전을 위해 브라우저 전체화면만 빠져나오는 중 */
var landMode="auto", landActive=false, landRotated=false; /* auto=기기 방향 따라감, on=강제 가로, off=강제 세로(실제 가로일 때만 유지) */
function nativeFsElement(){
  return document.fullscreenElement||document.webkitFullscreenElement||document.mozFullScreenElement||document.msFullscreenElement||null;
}
function requestNativeFs(el){
  var fn=el.requestFullscreen||el.webkitRequestFullscreen||el.mozRequestFullScreen||el.msRequestFullscreen;
  if(!fn) return null; /* iPhone Safari 등: CSS 고정 포지션 대체로 진행 */
  try{
    var pr=fn.call(el,{navigationUI:"hide"});
    if(pr&&pr.catch) return pr.catch(function(){ return fn.call(el); }); /* 옵션 미지원 브라우저 재시도 */
    return pr||null;
  }catch(e){
    try{ return fn.call(el)||null; }catch(e2){ return null; }
  }
}
function exitNativeFs(){
  if(!nativeFsElement()) return;
  var fn=document.exitFullscreen||document.webkitExitFullscreen||document.mozCancelFullScreen||document.msExitFullscreen;
  if(!fn) return;
  try{ var pr=fn.call(document); if(pr&&pr.catch) pr.catch(function(){}); }catch(e){}
}
function afterFs(pr,cb){
  if(pr&&pr.then) pr.then(cb,cb);
  else setTimeout(cb,80); /* 접두사 API는 Promise를 돌려주지 않는 경우가 있다 */
}
function lockLandscape(){
  try{
    if(screen.orientation&&screen.orientation.lock){
      return screen.orientation.lock("landscape"); /* 갤럭시 크롬/삼성 인터넷: 전체화면일 때만 허용 */
    }
    var legacy=screen.lockOrientation||screen.mozLockOrientation||screen.msLockOrientation;
    if(legacy) legacy.call(screen,"landscape");
  }catch(e){}
  return null;
}
/* 브라우저 전체화면 요소에는 UA 스타일이 transform:none·width/height:100%를 !important로 강제해
   방향 고정이 안 되면 브라우저 전체화면만 빠져나와
   CSS 고정 포지션 전체화면 + 가로 레이아웃으로 전환한다(교육 모드는 유지). */
function exitNativeForRotate(){
  if(!nativeFsElement()) return;
  fsKeepCss=true;
  exitNativeFs();
  setTimeout(function(){ fsKeepCss=false; applyLand(); },450);
}
function unlockOrientation(){
  try{
    if(screen.orientation&&screen.orientation.unlock){ screen.orientation.unlock(); return; }
    var legacy=screen.unlockOrientation||screen.mozUnlockOrientation||screen.msUnlockOrientation;
    if(legacy) legacy.call(screen);
  }catch(e){}
}
function updateFsBtn(){
  $("pa-btnFsTx").textContent=fsOn?"전체화면 종료":"전체화면";
  $("pa-btnFs").setAttribute("aria-label",fsOn?"전체화면 종료하고 검토 화면으로 복귀":"전체화면으로 교육 시작");
  $("pa-btnClose").setAttribute("aria-label",fsOn?"전체화면 종료":"플레이어 닫기 (과정 안내로)");
}
function enterFs(){
  if(fsOn) return null;
  fsOn=true;
  updateFsBtn();
  var pr=requestNativeFs($("pa-viewPlayer"));
  if(pr&&pr.catch) pr.catch(function(){}); /* iPhone Safari처럼 거부돼도 CSS 고정 포지션(100dvh) 전체화면 유지 */
  setTimeout(checkScrollEnd,90);
  return pr;
}
function toggleNativeFs(){ if(nativeFsElement()) exitFs(); else enterFs(); }
function exitFs(fromNative){
  if(!fsOn) return;
  fsOn=false;
  hideRotateHint();
  updateFsBtn();
  applyLand();
  if(!fromNative) exitNativeFs();
  setTimeout(checkScrollEnd,90);
}
function onNativeFsChange(){
  if(nativeFsElement()){ fsNative=true; updateAppHeight(); applyLand(); }
  else if(fsNative){
    fsNative=false;
    if(fsKeepCss){ fsKeepCss=false; updateAppHeight(); applyLand(); } /* 회전용 이탈: CSS 전체화면 유지 */
    else if(fsOn) exitFs(true); /* Esc·뒤로가기로 브라우저 전체화면을 빠져나온 경우 */
  }
}
["fullscreenchange","webkitfullscreenchange","mozfullscreenchange","MSFullscreenChange"].forEach(function(ev){
  document.addEventListener(ev,onNativeFsChange);
});
function startEducation(){
  enterFs();
  if(state.playing&&state.paused){ state.paused=false; setPlayIcon(); ensureAudio(); playAudio(); }
  else if(!state.playing) startTts(state.finished?0:state.chunk);
}
$("pa-btnFs").onclick=function(){ toggleNativeFs(); };


/* ---------- 가로보기 클래스 토글 · 실제 보이는 크기 ---------- */
var rotateHintTimer=null, lastAppW=0, lastAppH=0;
function updateAppHeight(){
  /* 실제 보이는 영역(visualViewport)을 쓰되 레이아웃 뷰포트를 넘지 않게 캡을 씌운다.
     앱 웹뷰에서 visualViewport가 실제 폭보다 크게 잡히면 회전 플레이어 오른쪽이 잘리므로,
     내림(floor) + innerWidth/innerHeight 상한으로 어느 축도 화면 밖으로 나가지 않게 한다. */
  var vv=window.visualViewport;
  var w=vv?vv.width:window.innerWidth, h=vv?vv.height:window.innerHeight;
  w=Math.min(w,window.innerWidth); h=Math.min(h,window.innerHeight);
  if(w&&Math.abs(Math.floor(w)-lastAppW)>2){ lastAppW=Math.floor(w); document.documentElement.style.setProperty("--app-w",lastAppW+"px"); }
  if(h&&Math.abs(Math.floor(h)-lastAppH)>2){ lastAppH=Math.floor(h); document.documentElement.style.setProperty("--app-h",lastAppH+"px"); }
}
function viewportSize(){
  var vv=window.visualViewport;
  var w=vv?vv.width:window.innerWidth, h=vv?vv.height:window.innerHeight;
  return {w:Math.min(w,window.innerWidth), h:Math.min(h,window.innerHeight)};
}
/* 실제로 보이는 영역: visualViewport·iframe(inner/client) 중 가장 작은 값을 쓰고,
   앱 하단바가 덮는 몫(--bottom-padding)과 상단바 몫(--top-padding, 있으면)을 뺀다.
   아이폰 앱에서는 iframe 높이가 기기 전체 높이(844 등)보다 작거나 하단바 아래까지
   이어져 있어, 고정 치수로 잡으면 회전 캔버스가 넘쳐 목차·도크가 겹쳐 보인다. */
function shellPad(name){
  var v=parseFloat(getComputedStyle(document.body).getPropertyValue(name));
  return isFinite(v)&&v>0?v:0;
}
function availRect(){
  var vv=window.visualViewport;
  var w=Math.min(window.innerWidth,document.documentElement.clientWidth||window.innerWidth);
  var h=Math.min(window.innerHeight,document.documentElement.clientHeight||window.innerHeight);
  var left=0, top=0;
  if(vv){
    w=Math.min(w,vv.width); h=Math.min(h,vv.height);
    left=vv.offsetLeft||0; top=vv.offsetTop||0;
  }
  var topPad=shellPad("--top-padding"), bottomPad=shellPad("--bottom-padding");
  top+=topPad;
  h=Math.max(160,h-topPad-bottomPad);
  return {w:Math.floor(w),h:Math.floor(h),left:left,top:top};
}
/* 가로 캔버스를 보이는 영역에 정확히 맞춘다. 최소 크기(560×300)보다
   보이는 영역이 작으면 캔버스는 최소 크기로 두고 전체를 scale로 축소해 가운데 놓는다. */
function fitLand(){
  updateAppHeight();
  var player=$("pa-viewPlayer");
  if(!player) return;
  if(!landActive){
    player.removeAttribute("data-land-key");
    ["--land-w","--land-h","--land-scale","--land-tx","--land-ty"].forEach(function(k){ player.style.removeProperty(k); });
    return;
  }
  var a=availRect();
  var budgetW=landRotated?a.h:a.w; /* 캔버스 너비가 쓸 수 있는 길이 */
  var budgetH=landRotated?a.w:a.h; /* 캔버스 높이가 쓸 수 있는 길이 */
  var W=Math.max(budgetW,560), H=Math.max(budgetH,300);
  var s=Math.min(budgetW/W,budgetH/H,1);
  var tx,ty;
  if(landRotated){
    /* translate→rotate(90°)→scale, origin 0 0: footprint는 x∈[tx-H·s,tx], y∈[ty,ty+W·s] */
    tx=a.left+(a.w+H*s)/2;
    ty=a.top+(a.h-W*s)/2;
  }else{
    tx=a.left+(a.w-W*s)/2;
    ty=a.top+(a.h-H*s)/2;
  }
  var landKey=[W,H,s.toFixed(4),Math.round(tx),Math.round(ty)].join("|");
  if(player.getAttribute("data-land-key")===landKey) return;
  player.setAttribute("data-land-key",landKey);
  player.style.setProperty("--land-w",W+"px");
  player.style.setProperty("--land-h",H+"px");
  player.style.setProperty("--land-scale",String(s));
  player.style.setProperty("--land-tx",tx+"px");
  player.style.setProperty("--land-ty",ty+"px");
}
function deviceLandscape(){
  var size=viewportSize();
  return size.w>size.h&&window.matchMedia("(orientation:landscape) and (max-height:520px) and (max-width:1020px)").matches;
}
function isPortraitPhone(){ return window.matchMedia("(max-width:1020px) and (orientation:portrait)").matches; }
function applyLand(){
  var dev=deviceLandscape();
  /* 사용자가 「가로보기」를 켜면(landMode=on) 기기를 돌려도 켠 상태를 유지한다.
     실제 가로에서는 회전 없이 가로 레이아웃, 세로로 돌리면 90° 회전 가로 레이아웃으로 이어진다.
     자동(auto)은 기기 방향을 따르고, 사용자가 끈 경우(off)는 세로로 돌리면 auto로 자연히 돌아온다. */
  if(landMode==="off"&&!dev) landMode="auto";
  var active=(landMode==="on")||(landMode==="auto"&&dev);
  var changed=(active!==landActive);
  landActive=active;
  var a=availRect();
  landRotated=active&&a.w<a.h;
  document.body.classList.toggle("edu-land",active);
  document.body.classList.toggle("edu-land-forced",landMode==="on");
  document.body.classList.toggle("edu-land-rotated",landRotated);
  var btn=$("pa-btnRotate");
  btn.setAttribute("aria-pressed",String(active));
  btn.setAttribute("aria-label",active?"세로보기로 전환":"가로보기 켜기");
  $("pa-btnRotateTx").textContent=active?"세로보기":"가로보기";
  if(active){ hideRotateHint(); window.scrollTo(0,0); }
  fitLand();
  if(changed) checkScrollEnd();
  if(active) setTimeout(fitLand,420); /* 앱 크롬·전체화면 전환이 자리 잡은 뒤 한 번 더 잰다 */
}
function showRotateHint(){
  if(landActive||!isPortraitPhone()) return;
  $("pa-rotateHint").classList.add("show");
  clearTimeout(rotateHintTimer);
  rotateHintTimer=setTimeout(hideRotateHint,8000);
}
function hideRotateHint(){
  var el=$("pa-rotateHint"); if(el) el.classList.remove("show");
  clearTimeout(rotateHintTimer);
}
$("pa-btnRotateClose").onclick=hideRotateHint;
$("pa-btnRotate").onclick=function(){
  if(landActive){
    /* 다시 누르면 세로로 복귀. 실제 가로 상태면 자동 전환을 잠시 끄고, 세로로 돌리면 자동 모드로 돌아간다. */
    landMode=deviceLandscape()?"off":"auto";
    unlockOrientation();
    applyLand();
    return;
  }
  /* 기기 방향·회전 잠금과 무관하게 가로 레이아웃 강제 활성화 */
  landMode="on";
  applyLand();
  hideRotateHint();
  var pr=fsOn?null:enterFs(); /* 전체화면으로 먼저 채우고, 갤럭시는 진입 후 방향 고정까지 시도 */
  afterFs(pr,function(){
    var lp=lockLandscape();
    if(lp&&lp.catch) lp.catch(function(){ exitNativeForRotate(); });
    setTimeout(function(){
      var size=viewportSize();
      if(landMode==="on"&&size.w<size.h) exitNativeForRotate(); /* 고정이 안 됐으면 CSS 가로 레이아웃으로 */
    },600);
  });
};
function onViewportChange(){
  updateAppHeight();
  applyLand();
  setTimeout(checkScrollEnd,90);
}
window.addEventListener("resize",onViewportChange);
window.addEventListener("orientationchange",function(){ setTimeout(onViewportChange,180); });
if(window.visualViewport){
  window.visualViewport.addEventListener("resize",onViewportChange);
}
if(window.ResizeObserver){
  /* iframe 자체 크기가 바뀌는 경우(앱 크롬 표시·숨김 등)에도 다시 잰다 */
  new ResizeObserver(function(){ if(landActive) fitLand(); }).observe(document.documentElement);
}
var landMq=window.matchMedia("(orientation:landscape) and (max-height:520px) and (max-width:1020px)");
if(landMq.addEventListener) landMq.addEventListener("change",onViewportChange);
else if(landMq.addListener) landMq.addListener(onViewportChange);
updateAppHeight();
applyLand();
/* ---------- PC 목차 드로어(기본 접힘 · 눌러서 열기) ---------- */
function tocIsOpen(){ var p=$("pa-viewPlayer"); return !!(p && p.classList.contains("toc-open")); }
function setToc(open){
  var pl=$("pa-viewPlayer"); if(!pl) return;
  var on=!!open;
  pl.classList.toggle("toc-open", on);
  var b=$("pa-btnSide");
  if(b){
    b.setAttribute("aria-expanded", String(on));
    b.setAttribute("aria-label", on?"교시 목차 닫기":"교시 목차 열기");
    b.setAttribute("title", on?"교시 목차 닫기 (Esc)":"교시·슬라이드 목차 열기");
  }
  var sc=$("pa-tocScrim");
  if(sc) sc.setAttribute("aria-hidden", String(!on));
}
$("pa-btnSide").onclick=function(){ setToc(!tocIsOpen()); };
if($("pa-btnTocClose")) $("pa-btnTocClose").onclick=function(){ setToc(false); var b=$("pa-btnSide"); if(b) b.focus(); };
if($("pa-tocScrim")) $("pa-tocScrim").onclick=function(){ setToc(false); };
document.addEventListener("keydown", function(e){
  if(e.key==="Escape" && tocIsOpen()){ setToc(false); var b=$("pa-btnSide"); if(b) b.focus(); }
});
$("pa-btnClose").onclick=function(){ API.close(); };
(function buildDots(){
  var wrap=null;
  if(!wrap) return;
  SLIDES.forEach(function(sl,i){
    var b=document.createElement("button");
    b.setAttribute("aria-label",(i+1)+"번 슬라이드 "+sl.title);
    b.innerHTML="<i></i>";
    b.onclick=function(){ goSlide(i) };
    wrap.appendChild(b);
  });
})();
/* ---------- 데스크탑 사이드바 목차 ---------- */
(function buildSidebar(){
  var lessons=null, slides=null;
  if(!lessons||!slides) return;
  var lh='<li><button class="cur" data-side-lesson="1"><span class="ln">1</span><span class="lt"><b>제1교시 · 법이 요구하는 최소선</b><span>안전보건 법령과 근로자의 권리·의무 · 17장</span></span></button></li>';
  for(var i=2;i<=8;i++){
    lh+='<li><button disabled aria-disabled="true"><span class="ln">'+i+'</span><span class="lt"><b>제'+i+'교시</b><span>잠김 · 제'+(i-1)+'교시를 먼저 완료하세요</span></span></button></li>';
  }
  lessons.innerHTML=lh;
  slides.innerHTML=SLIDES.map(function(sl,i){
    return '<li><button data-side-slide="'+i+'"><span class="sn">'+(i+1)+'</span><span class="st">'+esc(sl.title)+'</span><span class="sk">'+esc(KIND_LABEL[sl.kind]||"")+'</span></button></li>';
  }).join("");
  lessons.querySelector("[data-side-lesson]").onclick=function(){ goSlide(0); setToc(false); };
  slides.querySelectorAll("[data-side-slide]").forEach(function(b){
    b.onclick=function(){ setToc(false); goSlide(+b.getAttribute("data-side-slide")); };
  });
})();
/* ---------- 시트 ---------- */
function openSheet(html){ hideRotateHint(); $("pa-sheetContent").innerHTML=html; $("pa-sheetWrap").classList.add("open"); }
function closeSheet(){ $("pa-sheetWrap").classList.remove("open"); $("pa-pCapScript").setAttribute("aria-pressed","false"); }
$("pa-sheetDim").onclick=closeSheet;
function optChipText(){
  $("pa-optChipTxt").innerHTML=state.rate.toFixed(2).replace(/0$/,"")+'x · <span class="voices">'+state.voiceShort[state.voiceIdx]+" · </span>"+(state.auto?"자동":"수동");
  $("pa-btnOptions").setAttribute("aria-label","재생 옵션 열기 · 현재 목소리 "+state.voices[state.voiceIdx]);
}
function openOptions(){
  openSheet('<h3>재생 옵션</h3><p class="sub">자주 바꾸지 않는 설정은 여기에 접어 두고, 현재 상태만 아래 칩에 요약합니다.</p>'
  +'<div class="edu-opt-row"><div class="tx"><b>배속</b><span>해설 재생 속도</span></div><button class="edu-cycle" id="pa-optRate">'+state.rate+"x</button></div>"
  +'<div class="edu-opt-row" style="display:block"><div class="tx"><b>목소리</b><span>재생 중 바꿔도 현재 문장과 자막 위치가 유지됩니다.</span></div><div class="voice-grid" role="radiogroup" aria-label="강사 목소리 선택">'
  +(function(){var vs=(PLAN&&PLAN.audio&&PLAN.audio.voices)||[];
      return vs.map(function(v,i){return '<button class="voice-choice" role="radio" aria-checked="'+(i===state.voiceIdx)+'" data-voice-choice="'+i+'"><b>'+esc(v.label+' '+v.name)+'</b><span>'+esc(v.tone)+'</span></button>'}).join("");
    })()
  +'</div><p class="voice-status" id="pa-voiceStatus" aria-live="polite">현재 목소리 · '+state.voices[state.voiceIdx]+'</p>'
  +'<p class="voice-limit"><b>음성 파일 탑재됨:</b> 제1교시 17장 전체가 여성·남성 부드러운 중간톤 실제 음성 파일로 재생됩니다. 브라우저 한국어 음성이 없는 기기에서도 소리가 납니다.</p></div>'
  +'<div class="edu-opt-row"><div class="tx"><b>자동넘김</b><span>교육 시작 시 자동 재생, 해설이 끝나면 다음 슬라이드로 넘어가 이어서 재생 · OX·퀴즈에서는 멈춤</span></div><button class="edu-switch" id="pa-optAuto" role="switch" aria-checked="'+state.auto+'" aria-label="자동넘김"></button></div>'
  +'<div class="edu-opt-row"><div class="tx"><b>엄격 모드 (통과 게이트)</b><span>켜면 20초 체류 + 끝까지 스크롤해야 다음으로. 끄면 미리보기(자유 이동)</span></div><button class="edu-switch" id="pa-optStrict" role="switch" aria-checked="'+state.strict+'" aria-label="엄격 모드"></button></div>'
  +'<div class="edu-opt-row"><div class="tx"><b>목차</b><span>슬라이드 '+SLIDES.length+'장 전체 목록</span></div><button class="edu-cycle" id="pa-optToc">열기</button></div>'
  +'<button class="edu-sheet-close" data-pa-closesheet>닫기</button>');
  $("pa-optRate").onclick=function(){
    state.rate=RATES[(RATES.indexOf(state.rate)+1)%RATES.length];
    this.textContent=state.rate+"x"; optChipText(); if(pAudio) pAudio.playbackRate=state.rate;
    toast("배속 "+state.rate+"x로 바꿨습니다.");
  };
  document.querySelectorAll("[data-voice-choice]").forEach(function(btn){
    btn.onclick=function(){
      var next=+btn.getAttribute("data-voice-choice");
      var changed=switchVoice(next);
      document.querySelectorAll("[data-voice-choice]").forEach(function(x){
        x.setAttribute("aria-checked",String(+x.getAttribute("data-voice-choice")===state.voiceIdx));
      });
      $("pa-voiceStatus").textContent=(changed?"목소리를 바꿨습니다 · ":"현재 목소리 · ")+state.voices[state.voiceIdx]
        +(state.playing?" · 현재 문장("+(state.chunk+1)+"/"+state.chunks.length+")과 자막 위치를 유지합니다.":"");
    };
  });
  $("pa-optAuto").onclick=function(){
    state.auto=!state.auto; this.setAttribute("aria-checked",String(state.auto)); optChipText();
    if(state.auto){ scheduleAutoNext(); toast("자동넘김을 켰습니다. 해설이 끝나면 다음 슬라이드로 이어서 재생됩니다."); }
    else { clearTimeout(state.autoTimer); state.autoTimer=null; toast("자동넘김을 껐습니다."); }
  };
  $("pa-optStrict").onclick=function(){
    state.strict=!state.strict; this.setAttribute("aria-checked",String(state.strict));
    state.dwellLeft=state.dwell; checkScrollEnd(); startDwell(); updateGate();
    toast(state.strict?"엄격 모드: 20초 체류와 끝까지 스크롤이 필요합니다.":"미리보기 모드: 자유롭게 이동할 수 있습니다.");
  };
  $("pa-optToc").onclick=openToc;
}
$("pa-btnOptions").onclick=openOptions;
function openToc(){
  openSheet('<h3>제1교시 목차</h3><p class="sub">법이 요구하는 최소선 — 안전보건 법령과 근로자의 권리·의무 · 17장</p><div class="edu-toc-list">'
  +SLIDES.map(function(sl,i){return '<button class="'+(i===state.idx?"cur":"")+'" data-toc="'+i+'"><span class="tn">'+(i+1)+"</span><span>"+esc(sl.title)+'</span><span class="tk">'+esc(KIND_LABEL[sl.kind]||"")+"</span></button>"}).join("")
  +'</div><button class="edu-sheet-close" data-pa-closesheet>닫기</button>');
  document.querySelectorAll("[data-toc]").forEach(function(b){ b.onclick=function(){ closeSheet(); goSlide(+b.getAttribute("data-toc")); } });
}
/* PC에서는 하단 목차 버튼도 같은 드로어를 연다(모바일은 기존 시트) */
$("pa-btnToc").onclick=function(){
  if(window.matchMedia("(min-width:1021px)").matches){ setToc(!tocIsOpen()); }
  else openToc();
};
$("pa-pCapScript").onclick=function(){
  this.setAttribute("aria-pressed","true");
  openSheet('<h3>강사 해설 대본</h3><p class="sub">슬라이드 '+(state.idx+1)+" / "+SLIDES.length+" · "+esc(SLIDES[state.idx].title)+'</p><p class="edu-script-txt">'
  +state.chunks.map(function(c,i){return '<span class="cs'+(state.playing&&i===state.chunk?" on":"")+'" data-chunk="'+i+'">'+esc(c)+"</span>"}).join(" ")
  +'</p><button class="edu-sheet-close" data-pa-closesheet>닫기</button>');
};


/* ---------- 초기화 · 공개 API ---------- */
function bindSheetClose(){
  document.querySelectorAll('#pa-sheetWrap [data-pa-closesheet]').forEach(function(b){ b.onclick=function(){ closeSheet(); }; });
}
function applyVoices(){
  var vs=(PLAN && PLAN.audio && PLAN.audio.voices) || [];
  state.voices = vs.map(function(v){ return v.label + ' ' + (v.name||'') + ' · ' + v.tone; });
  state.voiceShort = vs.map(function(v){ return v.label; });
  if(!state.voices.length){
    state.voices=['여성 선희 · 차분하고 부드러운 중간톤','남성 인준 · 차분하고 부드러운 중간톤'];
    state.voiceShort=['여성','남성'];
  }
  if(state.voiceIdx>=state.voices.length) state.voiceIdx=0;
}
function setStageWidth(){
  var w=window.innerWidth, v = w>=1021 ? '1440' : (w>=360 ? '390' : '320');
  var st=$("pa-stage");
  if(st && st.getAttribute('data-w')!==v) st.setAttribute('data-w', v);
}
function renderSidebar(){
  var lessons=$("pa-sideLessons"), slides=$("pa-sideSlides");
  if(!lessons||!slides||!PLAN) return;
  var L=(PLAN.course && PLAN.course.lessons) || [];
  lessons.innerHTML = L.map(function(l){
    if(l.no===1) return '<li><button class="cur" data-side-lesson="1"><span class="ln">1</span><span class="lt"><b>제1교시 · '+esc(l.title)+'</b><span>'+esc(l.sub)+' · '+l.slides+'장</span></span></button></li>';
    return '<li><button disabled aria-disabled="true"><span class="ln">'+l.no+'</span><span class="lt"><b>제'+l.no+'교시 · '+esc(l.title)+'</b><span>잠김 · 사용자 승인 뒤 열립니다</span></span></button></li>';
  }).join('');
  var first=lessons.querySelector('[data-side-lesson]');
  if(first) first.onclick=function(){ goSlide(0); setToc(false); };
  slides.innerHTML = SLIDES.map(function(sl,i){
    return '<li><button data-side-slide="'+i+'"><span class="sn">'+(i+1)+'</span><span class="st">'+esc(sl.title)+'</span><span class="sk">'+esc(KIND_LABEL[sl.kind]||'')+'</span></button></li>';
  }).join('');
  slides.querySelectorAll('[data-side-slide]').forEach(function(b){
    b.onclick=function(){ setToc(false); goSlide(+b.getAttribute('data-side-slide')); };
  });
}
function bootPlayer(){
  SLIDES = (PLAN && PLAN.slides) || [];
  applyVoices();
  setStageWidth();
  if($("pa-pCourse")) $("pa-pCourse").textContent = PLAN.course.title;
  if($("pa-pModule")) $("pa-pModule").textContent = '제' + PLAN.lesson.no + '교시 · ' + (PLAN.course.lessons[0] && PLAN.course.lessons[0].title || '');
  if($("pa-pSeq")) $("pa-pSeq").textContent = '1 / ' + ((PLAN.course.lessons||[]).length || 8) + '교시';
  var dots=$("pa-pDots");
  if(dots){
    dots.innerHTML='';
    SLIDES.forEach(function(sl,i){
      var b=document.createElement('button');
      b.setAttribute('aria-label',(i+1)+'번 슬라이드 '+sl.title);
      b.innerHTML='<i></i>';
      b.onclick=function(){ goSlide(i); };
      dots.appendChild(b);
    });
  }
  renderSidebar();
  updateVoiceUi();
  updateFsBtn();
  renderSlide();
}
function loadData(){
  if(PLAN) return Promise.resolve(PLAN);
  return fetch(DATA_URL,{cache:'no-store'}).then(function(r){
    if(!r.ok) throw new Error('plan-a data '+r.status);
    return r.json();
  }).then(function(j){ PLAN=j; return j; });
}
function reportSlideDone(i){
  if(!PLAN || !window.EDU || !window.EDU._planaSlideDone) return;
  window.EDU._planaSlideDone(PLAN.course.id, PLAN.lesson.no, i+1, SLIDES.length);
}
function reportQuiz(score,pass){
  state.bestScore=Math.max(state.bestScore,score||0);
  if(!PLAN || !window.EDU || !window.EDU._planaQuiz) return;
  window.EDU._planaQuiz(PLAN.course.id, PLAN.lesson.no, score, pass);
}
function completeLesson(){
  if(!PLAN) return;
  if(!state.quizPass){ toast('확인 퀴즈 3문항 이상 정답이면 제1교시가 완료됩니다.'); return; }
  if(state.lessonDone){ API.close(); return; }
  state.lessonDone=true;
  if(window.EDU && window.EDU._planaComplete) window.EDU._planaComplete(PLAN.course.id, PLAN.lesson.no, state.bestScore);
  toast('제1교시를 완료했습니다. 과정 안내에서 확인할 수 있습니다.');
  setTimeout(function(){ API.close(); }, 900);
}
var savedScroll=null;
function saveScroll(){ try{ savedScroll={x:window.scrollX,y:window.scrollY}; window.scrollTo(0,0); }catch(e){} }
function restoreScroll(){ try{ if(savedScroll) window.scrollTo(savedScroll.x||0, savedScroll.y||0); }catch(e){} }

var API = {
  isOpen: function(){ return state.open; },
  preload: function(){ return loadData().catch(function(){ return null; }); },
  open: function(opts){
    opts = opts || {};
    var run = function(){
      bootPlayer();
      setToc(false);            /* PC 목차는 기본 접힘 */
      state.open = true;
      document.body.classList.add('edu-player-open','edu-fs');
      saveScroll();
      setStageWidth(); updateAppHeight(); applyLand();
      if(opts.slide!=null) goSlide(opts.slide,false);
      if(opts.autoplay!==false) startTts(0);
      setTimeout(function(){ showRotateHint(); checkScrollEnd(); }, 120);
    };
    if(PLAN){ run(); return; }
    loadData().then(run).catch(function(){
      if(window.EDU && window.EDU.toast) window.EDU.toast('제1교시 교안을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.','err');
    });
  },
  close: function(){
    stopTts(false);
    setToc(false);
    state.open = false;
    document.body.classList.remove('edu-player-open','edu-fs','edu-land','edu-land-forced','edu-land-rotated');
    if(nativeFsElement()) exitNativeFs();
    unlockOrientation();
    restoreScroll();
    if(window.EDU && window.EDU._planaClosed) window.EDU._planaClosed(PLAN?PLAN.course.id:null, PLAN?PLAN.lesson.no:null);
  },
  state: state,
  data: function(){ return PLAN; }
};

/* 버튼 연결 */
if($("pa-btnClose")) $("pa-btnClose").onclick=function(){ API.close(); };
if($("pa-pCapScript")) $("pa-pCapScript").onclick=function(){
  this.setAttribute('aria-pressed','true');
  openSheet('<h3>강사 해설 대본</h3><p class="sub">슬라이드 '+(state.idx+1)+' / '+SLIDES.length+' · '+esc(SLIDES[state.idx].title)+'</p><p class="edu-script-txt">'
    + state.chunks.map(function(c,i){return '<span class="cs'+(state.playing&&i===state.chunk?' on':'')+'" data-chunk="'+i+'">'+esc(c)+'</span>'}).join(' ')
    + '</p><button class="edu-sheet-close" data-pa-closesheet>닫기</button>');
  bindSheetClose();
};
if($("pa-btnAi")) $("pa-btnAi").onclick=function(){
  var panel=document.getElementById('hseAgentPanel');
  if(window.HAI && panel){ if(panel.classList.contains('hidden')) window.HAI.open(); else window.HAI.close(); return; }
  openSheet('<h3>✦ HSE AI</h3><p class="sub">이 슬라이드 내용으로 질문할 수 있습니다.</p><button class="edu-sheet-close" data-pa-closesheet>닫기</button>');
  bindSheetClose();
};
if($("pa-btnMore")) $("pa-btnMore").onclick=function(){
  openSheet('<h3>교안 도구</h3><p class="sub">상단바를 얇게 유지하려고 자주 쓰지 않는 도구를 모았습니다.</p>'
   +'<div class="edu-opt-row"><div class="tx"><b>PPT 내보내기</b><span>이 교시 슬라이드를 PPT 파일로</span></div><button class="edu-cycle" data-pa-act="ppt">내보내기</button></div>'
   +'<div class="edu-opt-row"><div class="tx"><b>공단 영상</b><span>안전보건공단 참고 영상 보기</span></div><button class="edu-cycle" data-pa-act="video">보기</button></div>'
   +'<div class="edu-opt-row"><div class="tx"><b>HSE AI에게 묻기</b><span>이 슬라이드 내용으로 질문</span></div><button class="edu-cycle" data-pa-act="ai">열기</button></div>'
   +'<button class="edu-sheet-close" data-pa-closesheet>닫기</button>');
  bindSheetClose();
  var ppt=document.querySelector('[data-pa-act="ppt"]'), vid=document.querySelector('[data-pa-act="video"]'), ai=document.querySelector('[data-pa-act="ai"]');
  if(ppt) ppt.onclick=function(){ closeSheet(); if(window.EDU&&window.EDU.pptxCurrent) window.EDU.pptxCurrent(); };
  if(vid) vid.onclick=function(){ closeSheet(); if(window.EDU&&window.EDU.openVideos) window.EDU.openVideos(); };
  if(ai) ai.onclick=function(){ closeSheet(); if($("pa-btnAi")) $("pa-btnAi").click(); };
};
document.addEventListener('click', function(e){
  var t=e.target;
  if(t && t.getAttribute && t.getAttribute('data-pa-closesheet')!==null){ closeSheet(); }
}, true);
window.addEventListener('resize', function(){ setStageWidth(); });
window.addEventListener('orientationchange', function(){ setTimeout(setStageWidth,180); });

window.EDU_PLANA = API;
if(window.EDU && window.EDU.registerPlana) window.EDU.registerPlana(API);
})();
