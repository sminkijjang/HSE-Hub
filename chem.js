/* ============================================================
   HSE Insight Hub — 🧪 화학물질 규제·MSDS 분석
     · 단일/복수 물질명·CAS 조회  → /api/chem-search
     · MSDS PDF(복수) 업로드 → PDF.js 텍스트 추출·Section 2/3/8/15 파싱
     · 비교 요약표 · 물질별 상세 카드 · CSV / 인쇄(PDF) 보고서
     · 로그인 시 Supabase chem_reports 에 개인 이력 저장
   ============================================================ */
const HC = (function () {
  'use strict';

  const SUPABASE_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  const PDFJS_SRC = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
  const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';

  const EXAMPLES = [
    ['벤젠', '벤젠'],
    ['황산·염산·질산', '황산, 염산, 질산'],
    ['톨루엔·자일렌·MEK', '톨루엔, 자일렌, MEK'],
    ['암모니아·염소', '암모니아, 염소'],
    ['복합물질(함량%)', '톨루엔 60% 에틸벤젠 40%'],
    ['CAS 혼합', '71-43-2, 108-88-3, 7664-93-9']
  ];

  const state = {
    booted: false,
    mode: 'text',
    busy: false,
    results: [],
    meta: null,
    counts: null,
    files: [],       // {name, size, items:[], product, sec2, sec8, sec15, error}
    history: [],
    session: null,
    savedKey: null,
    view: 'file',     // 'file' = MSDS 파일별 보기 / 'all' = 전체 합쳐서 보기
    lastInputType: 'text',
    lastQueryItems: []
  };
  let sb = null;

  /* ---------------- utils ---------------- */
  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(msg, type) {
    const box = $('toastContainer');
    if (!box) { console.log(msg); return; }
    const el = document.createElement('div');
    const tone = type === 'warn' ? 'bg-amber-600' : type === 'error' ? 'bg-rose-600' : type === 'ok' ? 'bg-emerald-600' : 'bg-navy-900';
    el.className = `${tone} text-white text-xs font-medium px-3.5 py-2.5 rounded-xl shadow-lg pointer-events-auto max-w-xs whitespace-pre-line`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 3200);
    setTimeout(() => el.remove(), 3600);
  }
  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(d);
  }

  /* ---------------- styles (print 포함) ---------------- */
  const STYLE = `
  #panel-chem .chem-chip{border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#E2E8F0;white-space:nowrap}
  #panel-chem .chem-chip:hover{background:rgba(245,158,11,.2);border-color:rgba(245,158,11,.6);color:#FDE68A}
  .chem-table-wrap{overflow-x:auto;border:1px solid #E2E8F0;border-radius:.75rem}
  .chem-table{border-collapse:separate;border-spacing:0;width:100%;min-width:1380px;font-size:11.5px}
  .chem-table th{position:sticky;top:0;background:#0F172A;color:#fff;font-weight:600;padding:8px 9px;text-align:left;white-space:nowrap;z-index:2}
  .chem-table td{padding:8px 9px;border-top:1px solid #EEF2F7;vertical-align:top;background:#fff}
  .chem-table tbody tr:nth-child(even) td{background:#FAFBFC}
  .chem-table td.chem-name{position:sticky;left:0;background:inherit;z-index:1;min-width:150px;box-shadow:1px 0 0 #E2E8F0}
  .chem-table td.mono{white-space:nowrap}
  .chem-table tbody tr:nth-child(even) td.chem-name{background:#FAFBFC}
  .chem-badge{display:inline-block;font-size:10px;line-height:1.35;padding:1px 5px;border-radius:5px;font-weight:600;white-space:nowrap}
  .chem-yes{background:#FEF2F2;color:#B91C1C;border:1px solid #FECACA}
  .chem-info{background:#EFF6FF;color:#1D4ED8;border:1px solid #BFDBFE}
  .chem-mid{background:#FFFBEB;color:#B45309;border:1px solid #FDE68A}
  .chem-no{background:#F1F5F9;color:#64748B;border:1px solid #E2E8F0}
  .chem-ok{background:#ECFDF5;color:#047857;border:1px solid #A7F3D0}
  .chem-card{border:1px solid #E2E8F0;border-radius:.9rem;background:#fff;overflow:hidden}
  .chem-card[open]{box-shadow:0 6px 20px -12px rgba(15,23,42,.35)}
  .chem-card summary{list-style:none;cursor:pointer}
  .chem-card summary::-webkit-details-marker{display:none}
  .chem-kv{display:grid;grid-template-columns:98px 1fr;gap:4px 10px;font-size:12px}
  .chem-kv dt{color:#64748B;font-weight:600}
  .chem-kv dd{color:#0F172A}
  .chem-file-block{border:1px solid #E2E8F0;border-radius:.85rem;background:#fff;overflow:hidden;margin-bottom:12px}
  .chem-file-block:last-child{margin-bottom:0}
  .chem-file-head{padding:9px 12px;background:#F8FAFC;border-bottom:1px solid #E2E8F0}
  .chem-file-block .chem-table-wrap{border:0;border-radius:0}
  #chemDrop.is-over{background:#FEF3C7;border-color:#F59E0B}
  .chem-sec{font-size:11.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word;color:#334155;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:.6rem;padding:8px 10px;max-height:180px;overflow:auto}
  .print-only{display:none}
  @media print{
    @page{size:A4;margin:10mm}
    html,body{background:#fff!important;height:auto!important}
    .print-hide{display:none!important}
    /* 화학물질 보고서 인쇄 — 화학 패널만 인쇄 흐름에 남긴다.
       (visibility로 숨기면 숨은 패널이 자리를 그대로 차지해 뒤쪽에 빈 페이지가 생긴다) */
    body.print-chem header, body.print-chem nav, body.print-chem footer, body.print-chem #toastContainer,
    body.print-chem #kpiSection, body.print-chem #sideCol, body.print-chem #contentCol > section:not(#panel-chem){display:none!important}
    body.print-chem main{padding:0!important;margin:0!important;max-width:none!important}
    body.print-chem #contentCol{display:block!important;width:100%!important;margin:0!important;padding:0!important}
    body.print-chem #panel-chem{display:block!important;position:static!important;width:auto!important;padding:0!important;margin:0!important}
    body.print-chem #chemRoot > div{border:0!important;box-shadow:none!important;border-radius:0!important;overflow:visible!important}
    body.print-chem #chemBody{padding:0!important}
    /* body 클래스가 없는 인쇄(Ctrl+P 등)에서도 같은 화면이 나가도록 :has로 한 번 더 건다 */
    body:has(#panel-chem:not(.hidden)) header, body:has(#panel-chem:not(.hidden)) nav,
    body:has(#panel-chem:not(.hidden)) footer, body:has(#panel-chem:not(.hidden)) #toastContainer,
    body:has(#panel-chem:not(.hidden)) #kpiSection, body:has(#panel-chem:not(.hidden)) #sideCol,
    body:has(#panel-chem:not(.hidden)) #contentCol > section:not(#panel-chem){display:none!important}
    body:has(#panel-chem:not(.hidden)) main{padding:0!important;margin:0!important;max-width:none!important}
    body:has(#panel-chem:not(.hidden)) #contentCol{display:block!important;width:100%!important;margin:0!important;padding:0!important}
    body:has(#panel-chem:not(.hidden)) #panel-chem{display:block!important;position:static!important;width:auto!important;padding:0!important;margin:0!important}
    body:has(#panel-chem:not(.hidden)) #chemRoot > div{border:0!important;box-shadow:none!important;border-radius:0!important;overflow:visible!important}
    body:has(#panel-chem:not(.hidden)) #chemBody{padding:0!important}

    .print-only{display:block!important}
    #chemReportTitle{display:block!important}
    #chemReport{display:block!important}
    /* 인쇄에서는 요약·비교표·출처를 앞 페이지에 모아 두고 상세 카드를 뒤에 둔다
       (카드가 페이지를 거의 다 차지해 출처만 홀로 남는 페이지가 생기는 것을 막는다) */
    #chemReport{display:flex!important;flex-direction:column}
    #chemReportTitle{order:0} #chemSummary{order:1} #chemMsdsResult{order:2}
    .chem-tableBlock{order:3;margin-top:0!important} #chemFooter{order:4}
    #chemCards{order:5;margin-top:8px!important}
    #chemSummary{break-inside:avoid;page-break-inside:avoid}
    /* 9열 비교 요약표 — 인쇄 폭에 고정 배치하고 모든 열을 페이지 안에 넣는다 */
    .chem-table-wrap{overflow:hidden!important;border-color:#94A3B8!important;border-radius:0!important}
    .chem-table{width:100%!important;min-width:0!important;max-width:100%!important;table-layout:fixed;font-size:8px}
    .chem-table, .chem-table *{font-size:8px!important;line-height:1.35!important}
    .chem-table col.c0{width:12%} .chem-table col.c1{width:8%} .chem-table col.c2{width:5%}
    .chem-table col.c3{width:12%} .chem-table col.c4{width:10%} .chem-table col.c5{width:16%}
    .chem-table col.c6{width:11%} .chem-table col.c7{width:6%} .chem-table col.c8{width:9%}
    .chem-table col.c9{width:11%}
    .chem-table th,.chem-table td{padding:3px 4px!important;white-space:normal!important;word-break:break-word;overflow-wrap:anywhere;vertical-align:top}
    .chem-table th{background:#0F172A!important;color:#fff!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .chem-table td{border-color:#CBD5E1!important;border-top:1px solid #CBD5E1!important}
    .chem-table td.mono{white-space:normal!important}
    /* 셀 안의 nowrap(함량기준·산안법 요약)이 옆 칸을 침범하지 않도록 인쇄에서는 줄바꿈 허용 */
    .chem-table .whitespace-nowrap{white-space:normal!important}
    .chem-table td.chem-name{position:static!important;box-shadow:none!important;min-width:0!important}
    .chem-table thead{display:table-header-group}
    .chem-table tr{break-inside:avoid;page-break-inside:avoid}
    .chem-table .chem-badge{font-size:7px!important;padding:0 3px!important;white-space:normal}
    /* MSDS 파일별 보기 — 파일 구분 헤더는 표와 붙여 두고, 헤더만 페이지 끝에 남지 않게 한다 */
    .chem-file-block{border-color:#94A3B8!important;border-radius:0!important;margin:0 0 8px!important;overflow:visible!important;break-inside:auto}
    .chem-file-block:last-child{margin-bottom:0!important}
    .chem-file-head{background:#F1F5F9!important;border-color:#CBD5E1!important;padding:5px 6px!important;break-inside:avoid;break-after:avoid;page-break-after:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .chem-file-head p{font-size:9px!important;line-height:1.3!important}
    .chem-file-block .chem-table-wrap{border:0!important;overflow:visible!important}
    .print-badges .chem-badge{display:inline-block;margin-left:2px}
    /* 상세 카드 — A4 가로 한 장에 카드 하나가 들어가도록 글자·여백을 줄인다.
       (카드가 한 장을 넘기면 꼬리만 남은 거의 빈 페이지가 생긴다) */
    .chem-card{break-inside:avoid;page-break-inside:avoid;border-color:#94A3B8!important;box-shadow:none!important}
    .chem-card, .chem-card *{font-size:9.5px!important;line-height:1.36!important}
    .chem-card summary{padding:5px 7px!important}
    .chem-card summary .text-sm{font-size:11px!important}
    .chem-card > div{padding:0 7px 6px!important}
    .chem-card h4{font-size:10px!important;margin-bottom:1px!important}
    .chem-card .grid{gap:4px 14px!important}
    .chem-card .pt-3{padding-top:4px!important}
    .chem-kv{grid-template-columns:76px 1fr!important;gap:0 6px!important}
    .chem-card summary{pointer-events:none}
    .chem-badge{border:1px solid #CBD5E1!important;color:#0F172A!important;background:#F8FAFC!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .chem-sec{max-height:none!important;overflow:visible!important}
    details.chem-card > div{display:block!important}
    #chemFooter{break-inside:avoid;page-break-inside:avoid}
  }`;

  /* ---------------- UI shell ---------------- */
  function shell() {
    return `
    <div class="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
      <div class="print-hide px-4 sm:px-5 pt-4 pb-4 bg-gradient-to-r from-navy-900 via-navy-800 to-navy-900 text-white">
        <div class="flex items-start justify-between gap-3 flex-wrap">
          <div class="min-w-0">
            <h2 class="text-base sm:text-lg font-bold tracking-tight">화학물질 규제·MSDS 분석</h2>
            <p class="text-[11.5px] text-slate-300 mt-1 leading-relaxed break-keep">물질명·CAS를 여러 개 한 번에 조회하고, MSDS 파일(PDF·DOCX·DOC·XLSX·XLS·HWPX·TXT·CSV) 여러 건을 올려 Section 3 구성성분을 자동 추출합니다. 화관법·산안법·위험물·고압가스·환경법 규제와 <b>고유번호·함량기준(%)</b>을 표로 비교하고 CSV·보고서로 내려받으세요. DB에 없는 물질은 화학물질정보처리시스템(KReACH)에서 실시간 조회합니다.</p>
          </div>
          <span class="text-[10px] px-2 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">정밀 DB 65종 + PubChem 실시간</span>
        </div>

        <div class="mt-3">
          <label for="chemInput" class="sr-only">화학물질명 또는 CAS 번호</label>
          <textarea id="chemInput" rows="2" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="none" data-lpignore="true" data-1p-ignore="true" data-form-type="other"
            placeholder="예: 벤젠, 71-43-2, 톨루엔 60%"
            class="w-full bg-white text-sm text-navy-900 placeholder-slate-400 px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 transition resize-y"></textarea>
          <p class="mt-1.5 text-[10.5px] leading-relaxed text-slate-400 break-keep">예시: 벤젠 · 71-43-2 · 톨루엔 60% 에틸벤젠 40% — 여러 물질은 <b class="font-semibold text-slate-300"><span class="whitespace-nowrap">쉼표·세미콜론·줄바꿈</span></b>으로 구분하고, <b class="font-semibold text-slate-300">성분별 함량(%)</b>까지 입력하면 법적 함량기준과 비교합니다. <b class="font-semibold text-slate-300">Enter</b>로 바로 조회.</p>
          <div id="chemChips" class="mt-2 flex flex-wrap items-center gap-1.5"></div>
          <div class="mt-2.5 flex flex-wrap items-center gap-2">
            <button type="button" id="chemSearchBtn" class="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white font-semibold text-xs sm:text-sm shadow-lg shadow-orange-600/20 transition active:scale-95">
              <svg viewBox="0 0 24 24" fill="none" class="w-4 h-4" aria-hidden="true"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.2-3.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
              규제정보 조회
            </button>
            <button type="button" id="chemMsdsBtn" class="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/25 text-white font-semibold text-xs sm:text-sm transition">
              📄 MSDS 파일 분석
            </button>
            <span class="text-[11px] text-slate-400">로그인 없이 조회·다운로드 모두 가능</span>
          </div>
        </div>

        <div id="chemDrop" class="mt-3 hidden rounded-xl border-2 border-dashed border-slate-500/60 bg-white/5 px-4 py-5 text-center transition">
          <input id="chemFile" type="file" multiple accept="${DOC_ACCEPT}" class="hidden">
          <p class="text-sm font-semibold text-white">MSDS PDF·DOCX·DOC·XLSX·XLS·HWPX·TXT·CSV를 끌어다 놓거나 <button type="button" id="chemPick" class="underline text-amber-300 hover:text-amber-200">파일 선택</button></p>
          <p class="text-[11px] text-slate-400 mt-1">여러 파일 동시 업로드 가능 · 모든 문서는 브라우저 안에서만 텍스트를 추출합니다(서버 저장·전송 없음)</p>
          <p class="text-[10.5px] text-slate-500 mt-0.5">스캔 PDF(이미지)는 OCR이 필요합니다 · 암호가 걸린 문서는 암호를 해제한 뒤 올려 주세요</p>
        </div>
      </div>

      <div id="chemToolbar" class="print-hide px-4 sm:px-5 py-2.5 border-b border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
        <div id="chemAuthBar" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate-600"></div>
        <div id="chemActions" class="flex flex-wrap items-center gap-1.5"></div>
      </div>

      <div id="chemBody" class="p-4 sm:p-5">
        <div id="chemIdle" class="rounded-xl border border-slate-200 bg-slate-50 p-5">
          <p class="text-sm font-semibold text-navy-900">조회할 물질을 입력하세요</p>
          <p class="text-[12px] text-slate-600 mt-1.5 leading-relaxed">예시 칩을 누르면 바로 조회됩니다. MSDS 파일(PDF·DOCX·DOC·XLSX·XLS·HWPX·TXT·CSV)을 올리면 <b>구성성분(Section 3)</b>의 물질명·CAS·함유량을 자동으로 뽑아 일괄 조회하고, <b>법적 함량기준(%)</b>과 비교합니다.</p>
          <ul class="mt-3 grid sm:grid-cols-2 gap-1.5 text-[11.5px] text-slate-600">
            <li>· 화관법 — 인체등유해성물질(구 유독물질)·사고대비물질 규정수량</li>
            <li>· 산안법 — 관리대상·특별관리·측정/특검 주기·TWA/STEL</li>
            <li>· 위험물안전관리법 — 유별·품명·지정수량</li>
            <li>· 고압가스·환경법 — 독성/가연성, 대기·수질·폐기물</li>
          </ul>
        </div>
        <div id="chemReport" class="hidden">
          <div id="chemReportTitle" class="print-only mb-3"></div>
          <div id="chemSummary"></div>
          <div id="chemMsdsResult"></div>
          <div id="chemTableBlock" class="mt-4 hidden"></div>
          <div id="chemCards" class="mt-4 space-y-2.5"></div>
          <div id="chemFooter" class="mt-4 hidden"></div>
        </div>
      </div>
    </div>`;
  }

  function inlineStyles() {
    if ($('chemStyle')) return;
    const s = document.createElement('style');
    s.id = 'chemStyle';
    s.textContent = STYLE;
    document.head.appendChild(s);
  }

  /* ---------------- boot ---------------- */
  function boot() {
    if (state.booted) return;
    const root = $('chemRoot');
    if (!root) return;
    state.booted = true;
    inlineStyles();
    root.innerHTML = shell();
    paintChips();
    bind();
    initSupabase();
    /* 브라우저 메뉴·Ctrl+P로 인쇄해도 화학 패널만 깔끔하게 나가도록 */
    window.addEventListener('beforeprint', () => {
      if ((state.results || []).length) {
        document.querySelectorAll('#panel-chem details.chem-card').forEach((d) => { d.open = true; });
      }
      setPrintState(true);
    });
    window.addEventListener('afterprint', () => setPrintState(false));
  }

  function paintChips() {
    const wrap = $('chemChips');
    if (!wrap) return;
    wrap.innerHTML = EXAMPLES.map(([label, value]) =>
      `<button type="button" class="chem-chip text-[11px] px-2.5 py-1 rounded-lg transition" data-q="${esc(value)}">${esc(label)}</button>`
    ).join('');
  }

  function bind() {
    const input = $('chemInput');
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      /* 한글·중국어 IME 조합 중의 Enter는 조합 확정용 — 검색하지 않는다. */
      if (e.isComposing || e.keyCode === 229) return;
      /* Shift+Enter는 줄바꿈(여러 물질 입력), Enter 단독·Ctrl/Cmd+Enter는 바로 조회 */
      if (e.shiftKey) return;
      e.preventDefault();
      switchMode('text');
      search();
    });
    $('chemChips').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-q]');
      if (!b) return;
      input.value = b.dataset.q;
      switchMode('text');
      search();
    });
    $('chemSearchBtn').addEventListener('click', () => { switchMode('text'); search(); });
    $('chemMsdsBtn').addEventListener('click', () => {
      const d = $('chemDrop');
      const willOpen = d.classList.contains('hidden');
      d.classList.toggle('hidden');
      if (willOpen) {
        state.files = [];
        if ($('chemMsdsResult')) $('chemMsdsResult').innerHTML = '';
      }
      if (!d.classList.contains('hidden')) d.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    $('chemPick').addEventListener('click', () => $('chemFile').click());
    $('chemFile').addEventListener('change', (e) => {
      const picked = e.target.files;
      handleFiles(picked);
      // 같은 파일을 다시 골라도 인식되도록 input 값 초기화
      setTimeout(() => { try { e.target.value = ''; } catch (err) { /* noop */ } }, 0);
    });
    const drop = $('chemDrop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation(); drop.classList.add('is-over');
    }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation(); drop.classList.remove('is-over');
    }));
    drop.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });
  }

  function switchMode(mode) {
    state.mode = mode;
    if (mode === 'msds') {
      $('chemDrop').classList.remove('hidden');
    }
  }

  /* ---------------- search ---------------- */
  /* 입력 분리 — 쉼표·세미콜론·줄바꿈으로 나누되 '1,2-디클로로에탄'처럼 숫자 사이의 쉼표는 이름의 일부로 본다 */
  function splitSegments(v) {
    const s = String(v || '');
    const out = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === ',') {
        const prev = s[i - 1] || '';
        const next = s[i + 1] || '';
        if (/\d/.test(prev) && /\d/.test(next)) { cur += ch; continue; }
        out.push(cur); cur = ''; continue;
      }
      if (ch === ';' || ch === '\n' || ch === '\r' || ch === '·') { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim()).filter(Boolean);
  }

  /* 이름 정리 — 앞뒤 구분자·괄호·'함량/함유' 같은 꼬리말을 뗀다 */
  function cleanName(s) {
    return String(s || '')
      .replace(/^[\s:：,;/·+&()[\]{}]+/, '')
      .replace(/[\s:：,;/·+&()[\]{}]+$/, '')
      .replace(/\s*(?:wt|vol)\s*%?$/i, '')
      .replace(/(?:함유량|함량|농도|순도)$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 한 항목 안에 여러 성분이 붙어 있으면("톨루엔 60% 에틸벤젠 40%") 성분별 이름·함량으로 나눈다 */
  function parseSegment(seg) {
    const s = String(seg || '');
    const out = [];
    const re = /(\d+(?:\.\d+)?)\s*%/g;
    let last = 0;
    let m;
    while ((m = re.exec(s))) {
      const nameRaw = s.slice(last, m.index);
      last = m.index + m[0].length;
      const name = cleanName(nameRaw);
      const pct = Number(m[1]);
      if (name) out.push({ name, pct });
      else if (out.length && !isNaN(pct)) out[out.length - 1].pct = pct;  /* 이름 없이 %만 이어지면 앞 항목의 함량 */
    }
    const tail = cleanName(s.slice(last));
    if (tail) out.push({ name: tail });
    if (!out.length) {
      const only = cleanName(s);
      return only ? [only] : [];
    }
    return out;
  }

  function parseInput() {
    const v = ($('chemInput') && $('chemInput').value) || '';
    const seen = new Set();
    const out = [];
    splitSegments(v).forEach((seg) => {
      parseSegment(seg).forEach((it) => {
        const name = typeof it === 'string' ? it : (it && it.name);
        if (!name) return;
        const k = String(name).toLowerCase().replace(/\s+/g, '');
        if (seen.has(k)) return;
        seen.add(k);
        out.push(it);
      });
    });
    return out;
  }

  async function search(items, inputType) {
    if (state.busy) return;
    const list = items || parseInput();
    if (!list.length) { toast('조회할 물질명 또는 CAS 번호를 입력해 주세요.', 'warn'); return; }
    if (list.length > 40) toast('한 번에 최대 40개까지 조회합니다. 앞에서부터 조회합니다.', 'warn');

    setBusy(true);
    $('chemIdle').classList.add('hidden');
    $('chemReport').classList.remove('hidden');
    $('chemSummary').innerHTML = loadingCard(list.length);
    $('chemMsdsResult').innerHTML = '';
    $('chemTableBlock').classList.add('hidden');
    $('chemCards').innerHTML = '';
    $('chemFooter').classList.add('hidden');

    try {
      const res = await fetch('/api/chem-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: list.slice(0, 40) })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      state.results = data.results || [];
      state.meta = data.meta;
      state.counts = data.counts;
      state.lastInputType = inputType || state.mode || 'text';
      /* MSDS 파일 분석은 「파일별 보기」가 기본, 직접 입력은 한 표 */
      state.view = state.lastInputType === 'msds' ? 'file' : 'all';
      state.lastQueryItems = list;
      state.savedKey = null;
      renderResults();
    } catch (e) {
      $('chemSummary').innerHTML = `<div class="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">조회 중 오류가 발생했습니다. ${esc(e.message || '')}<br><span class="text-[11.5px] text-rose-600">잠시 후 다시 시도해 주세요. 네트워크·API 응답 상태를 확인하세요.</span></div>`;
    } finally {
      setBusy(false);
      renderActions();
    }
  }

  function loadingCard(n) {
    return `<div class="rounded-xl border border-slate-200 bg-slate-50 p-5 flex items-center gap-3">
      <span class="inline-block w-4 h-4 rounded-full border-2 border-amber-500 border-t-transparent animate-spin"></span>
      <span class="text-sm text-slate-600">${n}개 물질의 규제정보를 조회하는 중… (정밀 DB 우선, 미확인 물질은 KReACH·PubChem 실시간 조회)</span>
    </div>`;
  }

  function setBusy(v) {
    state.busy = v;
    const b = $('chemSearchBtn');
    if (b) { b.disabled = v; b.classList.toggle('opacity-60', v); }
  }

  /* ---------------- rendering ---------------- */
  function badge(text, tone) {
    return `<span class="chem-badge chem-${tone}">${esc(text)}</span>`;
  }
  function yn(v, yes, tone) {
    if (v === 'y') return badge(yes, tone || 'yes');
    if (v === 'n') return badge('—', 'no');
    return badge('확인', 'mid');
  }
  function msdsPct(c) { return c.msdsPct ? c.msdsPct + '%' : '—'; }
  /* 함유량 라벨 — MSDS 파일에서 읽은 값과 직접 입력한 함량을 구분해 표시한다 */
  function pctWord() { return state.lastInputType === 'msds' ? 'MSDS' : '입력'; }

  /* 함량기준(%) 숫자만 뽑기 — '인체급성유해성 : 10%' → 10 */
  function pctNum(text) {
    const m = String(text || '').match(/(\d+(?:\.\d+)?)\s*%/g);
    if (!m) return null;
    return Math.max.apply(null, m.map((x) => parseFloat(x)));
  }

  /* '인체급성유해성 : 25% 인체만성유해성 : 1%' → '급성 25%·만성 1%' (표 열을 좁게 쓰기 위한 축약) */
  function limitShort(text) {
    const s = String(text || '');
    const out = [];
    const re = /(인체급성|인체만성|생태)유해성\s*:\s*(\d+(?:\.\d+)?)\s*%/g;
    let m;
    while ((m = re.exec(s))) {
      const k = m[1] === '인체급성' ? '급성' : m[1] === '인체만성' ? '만성' : '생태';
      out.push(k + ' ' + m[2] + '%');
    }
    return out.length ? out.join('·') : s;
  }

  /* MSDS 함유량 vs 법적 함량기준 비교 — 기준 이상이면 규제 대상 */
  function msdsCompare(c) {
    const pct = c.msdsPct != null && c.msdsPct !== '' ? parseFloat(c.msdsPct) : null;
    if (pct == null || isNaN(pct)) return null;
    const rows = [];
    const h = c.hwaryung || {};
    const a = h.accident || {};
    const base = pctNum(h.limit);
    if (base != null) rows.push({ label: '화관법 인체등유해성물질', base, hit: pct >= base });
    const acc = a.pct != null && a.pct !== '' ? parseFloat(a.pct) : pctNum(a.limitText);
    if (a.designated && acc != null && !isNaN(acc)) rows.push({ label: '화관법 사고대비물질', base: acc, hit: pct >= acc });
    const san = pctNum((c.sanan || {}).limit);
    if (san != null) rows.push({ label: (c.sanan || {}).special === 'y' ? '산안법 특별관리물질' : '산안법 관리대상유해물질', base: san, hit: pct >= san });
    if (!rows.length) return null;
    return { pct, rows };
  }

  function hwaryungCell(c, compact) {
    const h = c.hwaryung || {};
    const a = h.accident || {};
    const parts = [];
    if (h.toxic === 'y') parts.push(badge(h.regNo ? `인체등유해성 ${h.regNo}` : '인체등유해성물질', 'yes'));
    else if (h.toxic === 'n') parts.push(badge('비대상', 'no'));
    else parts.push(badge('확인', 'mid'));
    if (!compact && h.limit) parts.push(`<span class="block text-[10.5px] text-slate-600 mt-0.5">함량기준 ${esc(h.limit)}</span>`);
    if (a.designated) {
      parts.push(badge(`사고대비 ${a.lower ? a.lower + '/' + a.upper + 't' : (a.pct ? a.pct + '%' : '')}`, 'mid'));
      if (!compact && a.limitText) parts.push(`<span class="block text-[10.5px] text-slate-600 mt-0.5">함량기준 ${esc(a.limitText)}</span>`);
    }
    return parts.join(' ');
  }

  /* 비교 요약표 전용 — 화관법·산안법 함량기준을 한눈에 */
  function limitCell(c) {
    const h = c.hwaryung || {};
    const a = h.accident || {};
    const s = c.sanan || {};
    const lines = [];
    if (h.toxic === 'y' && h.limit) lines.push(`<span class="block whitespace-nowrap" title="${esc(h.limit)}"><b class="text-slate-700">화관법</b> ${esc(limitShort(h.limit))}<span class="text-[9.5px] text-slate-400"> 이상</span></span>`);
    if (a.designated) lines.push(`<span class="block whitespace-nowrap" title="${esc(a.limitText || '')}"><b class="text-slate-700">사고대비</b> ${esc(a.pct ? a.pct + '%' : '—')}<span class="text-[9.5px] text-slate-400"> 이상</span></span>`);
    if (s.limit) lines.push(`<span class="block whitespace-nowrap"><b class="text-slate-700">산안법</b> ${esc(s.limit)}${s.special === 'y' ? ' <span class="text-[9.5px] text-rose-600">특별</span>' : ''}</span>`);
    if (!lines.length) lines.push('<span class="text-[10.5px] text-slate-400">—</span>');
    const cmp = msdsCompare(c);
    if (cmp) {
      const over = cmp.rows.filter((r) => r.hit);
      lines.push(`<span class="block mt-0.5 whitespace-nowrap text-[10px] ${over.length ? 'text-rose-700 font-semibold' : 'text-emerald-700'}">${esc(pctWord())} ${esc(c.msdsPct)}% → ${over.length ? over.map((r) => r.label).join('·') + ' 기준 이상' : '모든 기준 미만'}</span>`);
    }
    return lines.join('');
  }
  function sananCell(c) {
    const s = c.sanan || {};
    const parts = [];
    parts.push(s.managed === 'y' ? badge('관리대상', 'info') : (s.managed === 'n' ? badge('관리대상 —', 'no') : badge('관리 확인', 'mid')));
    if (s.special === 'y') parts.push(badge('특별관리', 'yes'));
    if (s.measure) parts.push(`<span class="text-[10.5px] text-slate-500">측정 ${esc(s.measure)}${s.exam ? ' · 특검 ' + esc(s.exam) : ''}</span>`);
    if (c.twa) parts.push(`<span class="text-[10.5px] text-slate-600">TWA ${esc(c.twa)}${c.stel ? ' / STEL ' + esc(c.stel) : ''}</span>`);
    return parts.join(' ');
  }
  function dangerCell(c) {
    const d = c.dangerous;
    if (!d) return c.live ? badge('확인 필요', 'mid') : badge('비해당(자체DB)', 'no');
    const warn = d.conf !== 'h';
    return `${badge(d.class, 'mid')}<span class="block text-[10.5px] text-slate-600 mt-0.5">${esc(d.name)} · ${esc(d.qty)}${warn ? ' <span title="시행령 별표 원문 확인 권장" class="text-amber-600">≈</span>' : ''}</span>`;
  }
  function gasCell(c) {
    if (!c.gas) return badge('—', 'no');
    const t = [];
    if (c.gas.toxic) t.push('독성');
    if (c.gas.flammable) t.push('가연성');
    return badge(t.join('·') || '가스', 'mid');
  }
  function envCell(c) {
    const e = c.env || {};
    const m = { y: '대상', n: '—', '?': '확인' };
    const tone = (v) => (v === 'y' ? 'yes' : v === 'n' ? 'no' : 'mid');
    return `<span class="text-[10.5px] text-slate-600">대기 ${badge(m[e.air] || '확인', tone(e.air))}</span>
      <span class="text-[10.5px] text-slate-600 block mt-0.5">수질 ${badge(m[e.water] || '확인', tone(e.water))}</span>
      <span class="text-[10.5px] text-slate-600 block mt-0.5">폐기물 ${badge(m[e.waste] || '확인', tone(e.waste))}</span>`;
  }
  function dutyShort(c) {
    const d = (c.duties || []).slice(0, 2);
    return d.map((x) => `<span class="block text-[10.5px] text-slate-600 leading-snug">· ${esc(x.replace(/\(.*?\)/g, '').slice(0, 34))}</span>`).join('');
  }

  function renderResults() {
    const rs = state.results || [];
    if (!rs.length) {
      $('chemSummary').innerHTML = '<div class="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">결과가 없습니다.</div>';
      return;
    }
    const meta = state.meta || {};
    const unm = rs.filter((r) => r.status === 'unknown' || r.status === 'pubchem');
    /* 물질을 찾았더라도 API가 유사매칭·추정 경고를 내려주면 화면에 보여 준다.
       (예전에는 매칭 성공 결과의 notes를 버려 '정밀 DB로 정확히 찾은 결과'처럼 보였다) */
    const noted = rs.filter((r) => (r.notes || []).length && compoundOf(r));
    const notedHtml = noted.length ? `<div class="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11.5px] text-amber-900 leading-relaxed">
          <b>유사매칭·확인 필요:</b>
          <ul class="mt-1 space-y-0.5">${noted.map((r) => `<li>· <b>${esc(r.input)}</b> — ${(r.notes || []).map(esc).join(' ')}</li>`).join('')}</ul>
          <p class="mt-1 text-[10.5px] text-amber-800">여러 성분이 섞인 제품이라면 쉼표(,)로 구분하거나 성분별 함량으로 입력하세요(예: 톨루엔 60% 에틸벤젠 40%).</p>
        </div>` : '';
    const counts = state.counts || { total: rs.length, db: 0, kreach: 0, pubchem: 0, unknown: 0 };

    $('chemSummary').innerHTML = `
      <div class="rounded-xl border border-slate-200 bg-white p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-bold text-navy-900">총 <span class="mono">${counts.total}</span>개 ${state.lastInputType === 'msds' ? '성분' : '물질'}</span>
            ${state.lastInputType === 'msds' ? badge(`MSDS 파일 ${fileGroups(rs).filter((g) => g.file).length}건`, 'info') : ''}
            ${state.lastInputType === 'msds' && fileGroups(rs).some((g) => !g.file) ? badge('직접 입력 포함', 'mid') : ''}
            ${badge(`정밀 DB ${counts.db}`, 'ok')}
            ${counts.kreach ? badge(`KReACH 실시간 ${counts.kreach}`, 'info') : ''}
            ${counts.pubchem ? badge(`PubChem 보강 ${counts.pubchem}`, 'info') : ''}
            ${counts.unknown ? badge(`미확인 ${counts.unknown}`, 'mid') : ''}
          </div>
          <span class="text-[11px] text-slate-500">데이터 기준일 ${esc(meta.dataAsOf || '')} · ${fmtDate(new Date().toISOString())} 조회</span>
        </div>
        ${unm.length ? `<div class="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11.5px] text-amber-900 leading-relaxed">
          <b>확인 필요:</b> ${unm.map((u) => esc(u.input)).join(', ')} — ${counts.pubchem ? 'PubChem 식별정보로만 표시하며 국내 규제 해당 여부는 확인되지 않았습니다. ' : ''}KReACH(화학물질정보처리시스템)·KOSHA 원문에서 직접 확인하세요.
        </div>` : ''}
        ${notedHtml}
      </div>`;

    renderTables(rs);
    renderCards(rs);
    renderFooter();
    renderReportTitle();
    renderActions();
  }

  function renderReportTitle() {
    const el = $('chemReportTitle');
    if (!el) return;
    const n = (state.results || []).length;
    const msds = state.lastInputType === 'msds';
    const kind = msds ? 'MSDS 분석' : '물질 조회';
    const files = msds ? fileGroups(state.results || []).filter((g) => g.file).length : 0;
    const byFile = msds && state.view !== 'all' && files > 0;
    el.innerHTML = `<div style="border-bottom:2px solid #0F172A;padding-bottom:6px;margin-bottom:8px">
      <div style="font-size:15px;font-weight:800;color:#0F172A">화학물질 규제·관리 검토 보고서</div>
      <div style="font-size:10.5px;color:#475569;margin-top:2px">${esc(kind)} · ${n}개 물질${files ? ` · MSDS 파일 ${files}건` : ''}${byFile ? ' (파일별 구분)' : ''} · 출력 ${esc(fmtDate(new Date().toISOString()))} · K HSE insight HUB</div>
    </div>`;
  }

  /* KReACH 실시간 조회 결과를 상세카드·표에서도 같은 모양으로 보여주기 위한 변환 */
  function krToCompound(r) {
    const kr = r.kreach || {};
    const pc = r.pubchem || {};
    const acc = kr.accident || {};
    return {
      id: kr.cas || r.input, ko: kr.ko || r.input, en: kr.en || pc.nameEn || '', cas: kr.cas || pc.cas || '',
      formula: pc.formula || '', group: 'KReACH 실시간 조회',
      /* MSDS 파일에서 뽑은 함유량 — 실시간 조회 물질도 함량기준과 비교한다 */
      msdsPct: r.pct != null && r.pct !== '' ? String(r.pct) : undefined,
      twa: null, stel: null, ghs: pc.ghs || null,
      hwaryung: {
        toxic: kr.toxic ? 'y' : 'n', toxicConf: 'h', regNo: kr.regNo || null, limit: kr.limit || null,
        restricted: kr.restricted || [],
        accident: acc.designated
          ? { designated: true, no: acc.no, pct: acc.pct != null ? acc.pct : null, limitText: acc.limitText || null }
          : { designated: false },
      },
      sanan: { managed: '?', special: '?', specialPct: null, limit: null, measure: '', exam: '' },
      dangerous: null, gas: null, env: {}, hwapyeong: null, live: true,
      duties: ['국내 규제 항목·함량기준은 KReACH 원문에서 최종 확인하세요.'],
      note: '내부 65종 DB에 없는 물질입니다. 화학물질정보처리시스템(KReACH) 통합검색 실시간 조회 결과입니다.',
      links: r.links || [], kreach: kr,
    };
  }

  function compoundOf(r) {
    if (r.compound) return r.compound;
    if (r.status === 'kreach' && r.kreach) return krToCompound(r);
    return null;
  }

  /* ---- 표 한 개(10열 비교 요약표) ----
     파일별 보기에서는 MSDS 파일마다 이 표가 하나씩 따로 나온다. */
  function tableHtml(rs) {
    const rows = rs.map((r) => {
      const i = state.results.indexOf(r);
      const c = compoundOf(r);
      if (!c) {
        const p = r.pubchem || {};
        return `<tr>
          <td class="chem-name">${r.status === 'pubchem' ? badge('PubChem', 'info') + '<br>' : ''}<b>${esc(r.input)}</b></td>
          <td class="mono">${esc(p.cas || '—')}</td>
          <td>—</td>
          <td colspan="6" class="text-[11px] text-amber-800 bg-amber-50">${r.status === 'pubchem'
            ? `PubChem 식별정보: ${esc(p.nameEn || '')} ${p.formula ? '· ' + esc(p.formula) : ''} ${p.iupac ? '<br><span class="text-slate-500">' + esc(p.iupac) + '</span>' : ''}<br><b>국내 규제 항목은 확인되지 않았습니다 — KReACH/KOSHA 확인 필요</b>`
            : '<b>DB·KReACH·PubChem에서 확인되지 않았습니다 — 물질명 표기 또는 CAS를 확인하세요.</b>'}</td>
          <td>${(r.links || []).slice(0, 2).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener" class="text-[10.5px] text-blue-700 underline block">${esc(l.label)}</a>`).join('')}</td>
        </tr>`;
      }
      return `<tr>
        <td class="chem-name"><button type="button" class="text-left font-bold text-navy-900 hover:text-orange-600 underline underline-offset-2" onclick="HC.openCard(${i})">${esc(c.ko)}</button>
          ${(r.notes || []).length ? '<span class="block text-[9.5px] font-bold text-amber-700" title="' + esc((r.notes || []).join(' ')) + '">⚠ 유사매칭·확인</span>' : ''}
          <span class="block text-[10px] text-slate-500">${esc(c.en || '')}</span>
          <span class="block text-[9.5px] text-slate-400">${esc(c.group || '')}${c.kreach && c.kreach.ke ? ' · ' + esc(c.kreach.ke) : ''}</span></td>
        <td class="mono">${esc(c.cas)}</td>
        <td class="mono">${esc(msdsPct(c))}</td>
        <td>${hwaryungCell(c, true)}</td>
        <td>${limitCell(c)}</td>
        <td>${sananCell(c)}</td>
        <td>${dangerCell(c)}</td>
        <td>${gasCell(c)}</td>
        <td>${envCell(c)}</td>
        <td>${dutyShort(c)}</td>
      </tr>`;
    }).join('');

    return `<div class="chem-table-wrap">
        <table class="chem-table">
          <colgroup><col class="c0"><col class="c1"><col class="c2"><col class="c3"><col class="c4"><col class="c5"><col class="c6"><col class="c7"><col class="c8"><col class="c9"></colgroup>
          <thead><tr>
            <th>물질명</th><th>CAS No.</th><th>함유량</th><th>화관법<br><span class="font-normal text-[9.5px]">고유번호·지정</span></th><th>함량기준(%)<br><span class="font-normal text-[9.5px]">이상이면 규제</span></th><th>산안법</th><th>위험물안전관리법</th><th>고압가스</th><th>환경법</th><th>관리의무</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  /* ---- MSDS 파일별 그룹 ----
     파일명(원본 파일) 단위로 묶고, 파일 정보가 없는 직접 입력분은 「직접 입력」으로 모은다. */
  function fileGroups(rs) {
    const order = [];
    const map = {};
    rs.forEach((r) => {
      const k = r.file || '';
      if (!map[k]) { map[k] = { file: k, product: '', items: [] }; order.push(k); }
      if (!map[k].product && r.product && r.product !== k) map[k].product = r.product;
      map[k].items.push(r);
    });
    return order.map((k) => map[k]);
  }

  /* 파일 카드의 주요 규제 요약 배지 */
  function fileBadges(items) {
    let tox = 0, acc = 0, san = 0, dan = 0, chk = 0;
    items.forEach((r) => {
      const c = compoundOf(r);
      if (!c) { chk++; return; }
      const h = c.hwaryung || {}, a = h.accident || {}, sn = c.sanan || {};
      if (h.toxic === 'y') tox++;
      if (a.designated) acc++;
      if (sn.managed === 'y' || sn.special === 'y') san++;
      if (c.dangerous) dan++;
    });
    const out = [];
    if (tox) out.push(badge('화관법 유해 ' + tox, 'yes'));
    if (acc) out.push(badge('사고대비 ' + acc, 'mid'));
    if (san) out.push(badge('산안법 관리 ' + san, 'info'));
    if (dan) out.push(badge('위험물 ' + dan, 'mid'));
    if (chk) out.push(badge('확인필요 ' + chk, 'mid'));
    return out.length ? out.join(' ') : badge('규제 지정 없음', 'ok');
  }

  function viewToggleHtml(nFiles) {
    const on = state.view !== 'all';
    const base = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition';
    return `<div class="flex flex-wrap items-center justify-between gap-2 mb-2 print-hide">
        <div class="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
          <button type="button" onclick="HC.setView('file')" aria-pressed="${on}" class="${base} ${on ? 'bg-white text-navy-900 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-navy-900'}">📁 파일별 보기</button>
          <button type="button" onclick="HC.setView('all')" aria-pressed="${!on}" class="${base} ${!on ? 'bg-white text-navy-900 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-navy-900'}">📊 전체 합쳐서 보기</button>
        </div>
        <span class="text-[10.5px] text-slate-500">${on
          ? `MSDS 파일 <b class="text-navy-900">${nFiles}</b>건 — 파일마다 비교표를 따로 표시`
          : `모든 파일 <b class="text-navy-900">${nFiles}</b>건의 성분을 한 표로 합쳤습니다`}</span>
      </div>`;
  }

  /* ---- 조회 결과 표 영역 ---- */
  function renderTables(rs) {
    const box = $('chemTableBlock');
    if (!box) return;
    const msds = state.lastInputType === 'msds';
    const groups = msds ? fileGroups(rs) : [];
    const hasFiles = groups.some((g) => g.file);
    const byFile = msds && state.view !== 'all' && hasFiles;

    box.classList.remove('hidden');
    if (byFile) {
      box.innerHTML = `<div class="print-only" style="font-size:11px;font-weight:800;color:#0F172A;margin:0 0 4px">MSDS 파일별 비교 요약표 (${groups.length}건)</div>`
        + viewToggleHtml(groups.length) + groups.map((g) => {
        const key = g.file || '직접 입력';
        return `<section class="chem-file-block" data-file="${esc(key)}">
            <div class="chem-file-head">
              <div class="flex items-start justify-between gap-2 flex-wrap">
                <div class="min-w-0">
                  <p class="text-[12.5px] font-bold text-navy-900 break-all">${g.file ? '📄 ' + esc(g.file) : '✍️ 직접 입력'}</p>
                  <p class="text-[10.5px] text-slate-500 mt-0.5">${g.product ? '제품명 ' + esc(g.product) + ' · ' : ''}성분 ${g.items.length}개</p>
                </div>
                <div class="flex flex-wrap gap-1 justify-end print-badges">${fileBadges(g.items)}</div>
              </div>
            </div>
            ${tableHtml(g.items)}
          </section>`;
      }).join('');
      return;
    }

    box.innerHTML = `${msds && hasFiles ? viewToggleHtml(groups.length) : ''}
      <div class="flex items-center justify-between gap-2 mb-1.5 print-hide">
        <h3 class="text-sm font-bold text-navy-900">비교 요약표 <span class="text-[11px] font-normal text-slate-500">전체 ${rs.length}개 물질</span></h3>
        <span class="text-[10.5px] text-slate-500">≈ 표시는 시행령 별표 원문 확인 권장 · <span class="text-amber-700">확인</span>은 공식 확인 필요</span>
      </div>
      ${tableHtml(rs)}`;
  }

  function setView(v) {
    state.view = v === 'all' ? 'all' : 'file';
    renderResults();
    const el = $('chemTableBlock');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderCards(rs) {
    const cards = rs.map((r, i) => {
      const c = compoundOf(r);
      if (!c) {
        const p = r.pubchem || {};
        return `<details class="chem-card" id="chemCard-${i}">
          <summary class="px-4 py-3 flex items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">${badge(r.status === 'pubchem' ? 'PubChem 식별정보' : '미확인', 'mid')}<span class="text-sm font-bold text-navy-900">${esc(r.input)}</span></div>
              <p class="text-[11px] text-slate-500 mt-0.5">${esc(p.nameEn || '')} ${p.formula ? '· ' + esc(p.formula) : ''} ${p.molecularWeight ? '· ' + esc(p.molecularWeight) : ''}</p>
            </div>
            <span class="text-slate-400 text-xs">▾</span>
          </summary>
          <div class="px-4 pb-4">
            ${p.iupac ? `<p class="text-[11.5px] text-slate-600 mb-2">IUPAC: ${esc(p.iupac)}</p>` : ''}
            <div class="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-[11.5px] text-amber-900 leading-relaxed">
              ${(r.notes || []).map(esc).join('<br>')}
            </div>
            <div class="mt-2 flex flex-wrap gap-1.5">${(r.links || []).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener" class="text-[11px] px-2 py-1 rounded-lg border border-slate-200 text-slate-700 hover:border-amber-400 hover:text-orange-600">${esc(l.label)} ↗</a>`).join('')}</div>
          </div>
        </details>`;
      }
      const h = c.hwaryung || {}, a = h.accident || {}, s = c.sanan || {}, e = c.env || {};
      const ghs = c.ghs || {};
      return `<details class="chem-card" id="chemCard-${i}">
        <summary class="px-4 py-3 flex items-start justify-between gap-3 bg-white">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-sm font-bold text-navy-900">${esc(c.ko)}</span>
              <span class="text-[11px] text-slate-500 mono">${esc(c.cas)}</span>
              ${c.formula ? `<span class="text-[11px] text-slate-500">${esc(c.formula)}</span>` : ''}
              ${ghs.signal ? badge('GHS ' + ghs.signal, ghs.signal === '위험' ? 'yes' : 'mid') : ''}
              ${c.msdsPct ? badge(pctWord() + ' ' + c.msdsPct + '%', 'info') : ''}
              ${(r.notes || []).length ? badge('유사매칭 확인', 'mid') : ''}
            </div>
            <p class="text-[11px] text-slate-500 mt-1">${esc(c.en || '')}${c.group ? ' · ' + esc(c.group) : ''}</p>
            <div class="mt-1 flex flex-wrap gap-1">${hwaryungCell(c)} ${s.special === 'y' ? badge('특별관리물질', 'yes') : ''} ${a.designated ? badge(a.lower ? `사고대비 규정수량 ${a.lower}/${a.upper}톤` : `사고대비 함량기준 ${a.pct || ''}%`, 'mid') : ''}</div>
          </div>
          <span class="text-slate-400 text-xs print-hide">▾</span>
        </summary>
        <div class="px-4 pb-4 border-t border-slate-100">
          <div class="grid sm:grid-cols-2 gap-4 pt-3">
            <div>
              <h4 class="text-[11px] font-bold text-navy-900 mb-1.5">① 화관법 (화학물질관리법)</h4>
              <dl class="chem-kv">
                <dt>유해화학물질</dt><dd>${h.toxic === 'y' ? '<b class="text-rose-700">인체등유해성물질(구 유독물질) 지정</b>' : h.toxic === 'n' ? '<b class="text-emerald-700">비대상</b> <span class="text-[10px] text-slate-500">(KReACH 고시정보 없음)</span>' : '확인 필요'}
                  ${h.regNo ? `<span class="block text-[10.5px] text-slate-600">고유번호 <b>${esc(h.regNo)}</b></span>` : ''}
                  ${h.limit ? `<span class="block text-[10.5px] text-slate-600">혼합물 함량기준 <b>${esc(h.limit)}</b></span>` : ''}
                  ${(h.restricted || []).length ? `<span class="block text-[10.5px] text-rose-700">${h.restricted.map((x) => esc(x.kind + ' ' + x.no)).join(' · ')}</span>` : ''}</dd>
                <dt>사고대비물질</dt><dd>${a.designated
                  ? `지정 — ${a.limitText ? '함량기준 ' + esc(a.limitText) : '함량기준 ' + esc(a.pct || '?') + '% 이상 함유 혼합물'}${a.star ? ' (함량·용도별 구분 있음)' : ''}<br><span class="text-[10.5px] text-slate-600">${a.lower ? `하위 규정수량 ${esc(a.lower)}톤 / 상위 규정수량 ${esc(a.upper)}톤` : esc(a.qtyNote || '규정수량 확인 필요')}</span>`
                  : '비대상 — KReACH 고시정보에 지정 없음'}</dd>
                <dt>영업·시설</dt><dd class="text-[11.5px]">${h.toxic === 'y' || a.designated ? '영업허가 또는 영업신고 대상 확인 · 취급시설 설치검사·정기검사' : '유해화학물질·사고대비물질 미해당 — 해당 없음'}</dd>
                <dt>사고대비 계획서</dt><dd class="text-[11.5px]">${a.designated ? `하위 규정수량(${esc(a.lower || '별표 확인')}톤) 이상 취급 시 화학사고예방관리계획서 작성·제출` : '취급량 기준 미달 여부 확인'}</dd>
              </dl>
            </div>
            <div>
              <h4 class="text-[11px] font-bold text-navy-900 mb-1.5">② 산업안전보건법</h4>
              <dl class="chem-kv">
                <dt>관리대상</dt><dd>${s.managed === 'y' ? '관리대상유해물질' : s.managed === 'n' ? '미해당' : '확인 필요'}</dd>
                <dt>특별관리</dt><dd>${s.special === 'y' ? `특별관리물질${s.specialPct ? ' (' + esc(s.specialPct) + ')' : ''}${s.limitNote ? ' <span class="text-[10px] text-slate-500">— ' + esc(s.limitNote) + '</span>' : ''}` : s.special === 'n' ? '미해당' : '확인 필요'}</dd>
                <dt>함량기준</dt><dd>${s.limit ? `<b>${esc(s.limit)}</b> <span class="text-[10px] text-slate-500">${esc(s.limitBasis || '')}</span>` : '—'}</dd>
                <dt>노출기준</dt><dd class="mono">${c.twa ? 'TWA ' + esc(c.twa) : 'TWA —'}${c.stel ? ' / ' + esc(c.stel) : ''}</dd>
                <dt>작업환경측정</dt><dd>${esc(s.measure || '—')}${s.special === 'y' ? ' (임시·단시간 작업도 실시)' : ''}</dd>
                <dt>특수건강진단</dt><dd>${esc(s.exam || '—')}</dd>
                <dt>GHS</dt><dd class="text-[11px]">${esc(ghs.signal || '')} ${(ghs.h || []).join(' ')}${ghs.note ? `<span class="block text-[10.5px] text-slate-500 mt-0.5">${esc(ghs.note)}</span>` : ''}</dd>
              </dl>
            </div>
            <div>
              <h4 class="text-[11px] font-bold text-navy-900 mb-1.5">③ 위험물안전관리법·고압가스</h4>
              <dl class="chem-kv">
                <dt>위험물</dt><dd>${c.dangerous ? `${esc(c.dangerous.class)} · ${esc(c.dangerous.name)}<span class="block text-[10.5px] text-slate-600">지정수량 ${esc(c.dangerous.qty)}${c.dangerous.conf !== 'h' ? ' ≈ (시행령 별표 확인)' : ''}</span>` : '비해당(자체DB)'}</dd>
                <dt>지정수량 배수</dt><dd>${c.dangerous ? '저장량 ÷ 지정수량 = 배수 → 위험물 저장소·관리자 선임 기준 확인' : '—'}</dd>
                <dt>고압가스</dt><dd>${c.gas ? `${c.gas.toxic ? '독성가스' : '비독성'} · ${c.gas.flammable ? '가연성' : '비가연성'}` : '—'}</dd>
              </dl>
            </div>
            <div>
              <h4 class="text-[11px] font-bold text-navy-900 mb-1.5">④ 환경법</h4>
              <dl class="chem-kv">
                <dt>대기</dt><dd>${e.air === 'y' ? '특정대기유해물질' : e.air === 'n' ? '비해당(자체DB)' : '확인 필요'}</dd>
                <dt>수질</dt><dd>${e.water === 'y' ? '특정수질유해물질' : e.water === 'n' ? '비해당(자체DB)' : '확인 필요'}</dd>
                <dt>폐기물</dt><dd>${e.waste === 'y' ? '지정폐기물(폐유기용제·폐산·폐알칼리 등)' : e.waste === 'n' ? '일반폐기물' : '확인 필요'}</dd>
                ${e.note ? `<dt>비고</dt><dd class="text-[11px] text-slate-600">${esc(e.note)}</dd>` : ''}
              </dl>
            </div>
          </div>

          ${(function () {
            const cmp = msdsCompare(c);
            if (!cmp) return '';
            const over = cmp.rows.filter((x) => x.hit);
            return `<div class="mt-3 rounded-lg border ${over.length ? 'border-rose-200 bg-rose-50' : 'border-emerald-200 bg-emerald-50'} px-3 py-2.5">
              <h4 class="text-[11px] font-bold ${over.length ? 'text-rose-800' : 'text-emerald-800'} mb-1">${esc(pctWord())} 함유량 vs 법적 함량기준</h4>
              <p class="text-[11.5px] ${over.length ? 'text-rose-900' : 'text-emerald-900'} leading-relaxed">
                이 제품의 <b>${esc(c.msdsPct)}%</b>${over.length
                  ? ` — <b>${over.map((x) => esc(x.label + ' ' + x.base + '% 이상')).join(', ')}</b> 기준을 넘어 <b>규제 대상</b>입니다.`
                  : ' — 화관법·산안법 함량기준에 모두 미달합니다.'}
              </p>
              <ul class="mt-1 grid sm:grid-cols-2 gap-x-3 text-[10.5px] ${over.length ? 'text-rose-800' : 'text-emerald-800'}">
                ${cmp.rows.map((x) => `<li>· ${esc(x.label)} 기준 ${esc(x.base)}% 이상 → <b>${x.hit ? '기준 이상' : '미만'}</b></li>`).join('')}
              </ul>
            </div>`;
          })()}

          <div class="mt-3">
            <h4 class="text-[11px] font-bold text-navy-900 mb-1.5">⑤ 주요 관리의무</h4>
            <ul class="grid sm:grid-cols-2 gap-x-4 gap-y-1 text-[11.5px] text-slate-700">
              ${(c.duties || []).map((d) => `<li class="flex gap-1.5"><span class="text-amber-500">·</span><span>${esc(d)}</span></li>`).join('')}
            </ul>
          </div>

          ${c.note ? `<div class="mt-3 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2.5 text-[11.5px] text-slate-700 leading-relaxed"><b class="text-navy-900">실무 포인트</b><br>${esc(c.note)}</div>` : ''}

          ${(r.notes || []).length ? `<div class="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">${(r.notes || []).map(esc).join('<br>')}</div>` : ''}
          ${c.kreach && (c.kreach.ke || c.kreach.fetchedAt) ? `<div class="mt-2 text-[10px] text-slate-500">KReACH ${esc(c.kreach.ke || '')}${c.kreach.fetchedAt ? ' · ' + esc(c.kreach.fetchedAt) + ' 조회' : ''}${c.kreach.registered ? ' · ' + esc(c.kreach.registered) : ''}</div>` : ''}
          <div class="mt-3 flex flex-wrap gap-1.5 print-hide">
            ${(c.links || []).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener" class="text-[11px] px-2 py-1 rounded-lg border border-slate-200 text-slate-700 hover:border-amber-400 hover:text-orange-600">${esc(l.label)} ↗</a>`).join('')}
          </div>
          <div class="mt-2 text-[10px] text-slate-400 print-only">링크: ${(c.links || []).map((l) => esc(l.label)).join(' · ')}</div>
        </div>
      </details>`;
    }).join('');
    $('chemCards').innerHTML = cards;
  }

  function renderFooter() {
    const meta = state.meta || {};
    const srcs = meta.sources || {};
    $('chemFooter').classList.remove('hidden');
    $('chemFooter').innerHTML = `
      <div class="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-[10.5px] text-slate-500 leading-relaxed">
        <b class="text-slate-700">출처·기준</b> · ${esc(meta.notice || '')}
        <div class="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          ${Object.keys(srcs).map((k) => `<a href="${esc(srcs[k].url)}" target="_blank" rel="noopener" class="underline hover:text-orange-600">${esc(srcs[k].label)}</a>`).join('')}
        </div>
        <div class="mt-1.5 text-[10px] text-slate-400">${esc(meta.disclaimer || '')}</div>
      </div>`;
  }

  function openCard(i) {
    const el = $('chemCard-' + i);
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('ring-2', 'ring-amber-400');
    setTimeout(() => el.classList.remove('ring-2', 'ring-amber-400'), 1600);
  }

  /* ---------------- actions (download / save / history) ---------------- */
  function renderActions() {
    const bar = $('chemActions');
    if (!bar) return;
    const has = (state.results || []).length > 0;
    bar.innerHTML = `
      ${has ? `<button type="button" onclick="HC.downloadCsv()" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition">📊 CSV 다운로드</button>
      <button type="button" onclick="HC.printReport()" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-semibold transition">📄 보고서 인쇄/PDF</button>` : ''}
      ${state.session && has ? `<button type="button" onclick="HC.saveCurrent()" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-navy-900 text-[11px] font-bold transition">💾 내 이력에 저장</button>` : ''}
      ${state.session ? `<button type="button" onclick="HC.toggleHistory()" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:border-amber-400 text-[11px] font-semibold transition">📂 내 조회 이력</button>` : ''}`;
    if ($('chemHistoryPanel') && state.session) paintHistory();
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return '"' + s.replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
  }
  function downloadCsv() {
    const rs = state.results || [];
    if (!rs.length) return;
    const head = ['MSDS 파일명', '물질명', '영문명', 'CAS No.', '분자식', 'MSDS 함유량(%)', 'GHS 신호어', '유해위험문구(H-code)',
      '화관법-인체등유해성물질', '화관법-고유번호', '화관법-함량기준', '화관법-제한/금지/허가', '화관법-사고대비물질', '사고대비 함량기준(%)', '사고대비 함량기준(문구)',
      '하위 규정수량(톤)', '상위 규정수량(톤)', '산안법-관리대상', '산안법-특별관리', '산안법-함량기준', '특별관리 관리범위', 'TWA', 'STEL',
      '작업환경측정', '특수건강진단', '위험물 유별', '위험물 품명', '지정수량', '고압가스(독성)', '고압가스(가연성)',
      '환경법-특정대기', '환경법-특정수질', '지정폐기물', 'MSDS 함유량 기준대비', 'KReACH 화학물질정보(KE)', '주요 관리의무', '실무 포인트', '조회 상태'];
    const yn = (v) => (v === 'y' ? '대상' : v === 'n' ? '비해당' : '확인 필요');
    const lines = [head.map(csvCell).join(',')];
    rs.forEach((r) => {
      const c = compoundOf(r);
      if (!c) {
        const p = r.pubchem || {};
        lines.push([r.file || '', r.input, p.nameEn || '', p.cas || '', p.formula || '', '', '', '',
          '확인 필요', '', '', '', '확인 필요', '', '', '', '', '확인 필요', '확인 필요', '', '', '', '', '', '', '', '', '', '', '확인 필요', '확인 필요', '확인 필요',
          '', '', 'KReACH·PubChem에서 확인되지 않음 — 원문 확인 필요', '', r.status === 'pubchem' ? 'PubChem 보강' : '미확인'].map(csvCell).join(','));
        return;
      }
      const h = c.hwaryung || {}, a = h.accident || {}, s = c.sanan || {}, e = c.env || {}, d = c.dangerous || {};
      const cmp = msdsCompare(c);
      const cmpTxt = cmp ? cmp.rows.map((x) => `${x.label} ${x.base}% ${x.hit ? '이상(규제)' : '미만'}`).join(' / ') : '';
      lines.push([
        r.file || '', c.ko, c.en || '', c.cas, c.formula || '', c.msdsPct || '',
        (c.ghs && c.ghs.signal) || '', ((c.ghs && c.ghs.h) || []).join(' '),
        yn(h.toxic), h.regNo || '', h.limit || '', (h.restricted || []).map((x) => x.kind + ' ' + x.no).join(' '),
        a.designated ? '대상' : '비대상', a.designated ? (a.pct || '') : '', a.designated ? (a.limitText || '') : '',
        a.designated ? (a.lower || '') : '', a.designated ? (a.upper || '') : '',
        yn(s.managed), yn(s.special), s.limit || '', s.specialPct || '', c.twa || '', c.stel || '',
        s.measure || '', s.exam || '',
        d.class || '', d.name || '', d.qty || '',
        c.gas ? (c.gas.toxic ? '독성' : '비독성') : '', c.gas ? (c.gas.flammable ? '가연성' : '비가연성') : '',
        yn(e.air), yn(e.water), yn(e.waste),
        cmpTxt, (c.kreach && c.kreach.ke) || '',
        (c.duties || []).join(' | '), c.note || '', c.live ? 'KReACH 실시간' : '정밀 DB'
      ].map(csvCell).join(','));
    });
    const csv = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `화학물질_규제비교_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('CSV 파일을 내려받았습니다. (UTF-8 BOM — Excel 한글 정상)', 'ok');
  }

  function printReport() {
    if (!(state.results || []).length) return;
    document.querySelectorAll('#panel-chem details.chem-card').forEach((d) => { d.open = true; });
    renderReportTitle();
    setPrintState(true);
    setTimeout(() => window.print(), 150);
  }

  /* 인쇄용 페이지 설정·본문 격리는 인쇄하는 동안에만 건다.
     (A4 가로 @page는 문서 전체에 걸리므로 인쇄 직전에 넣고 afterprint에서 걷어낸다) */
  const PRINT_PAGE_ID = 'chemPrintPage';
  function setPrintPage(on) {
    const old = document.getElementById(PRINT_PAGE_ID);
    if (on) {
      if (old) return;
      const s = document.createElement('style');
      s.id = PRINT_PAGE_ID;
      s.textContent = '@media print{@page{size:A4 landscape;margin:10mm}}';
      document.head.appendChild(s);
    } else if (old) {
      old.remove();
    }
  }
  function setPrintState(on) {
    const panel = $('panel-chem');
    const active = !!(panel && !panel.classList.contains('hidden'));
    const hasReport = (state.results || []).length > 0;
    document.body.classList.toggle('print-chem', !!(on && active));
    setPrintPage(!!(on && active && hasReport));
  }

  /* ---------------- MSDS ---------------- */
  let pdfjsPromise = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsPromise) return pdfjsPromise;
    pdfjsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PDFJS_SRC;
      s.onload = () => {
        try {
          if (window.pdfjsLib) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
            resolve(window.pdfjsLib);
          } else reject(new Error('PDF 라이브러리를 초기화하지 못했습니다.'));
        } catch (e) { reject(e); }
      };
      s.onerror = () => reject(new Error('PDF.js를 불러오지 못했습니다. 네트워크를 확인하세요.'));
      document.head.appendChild(s);
    });
    return pdfjsPromise;
  }

  async function pdfText(file) {
    const lib = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const base = PDFJS_SRC.replace('/build/pdf.min.js', '/');
    const pdf = await lib.getDocument({
      data: buf,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      useSystemFonts: true
    }).promise;
    let out = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 40); p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      // 줄바꿈 복원: y좌표가 바뀌면 개행
      let lastY = null, line = [];
      const lines = [];
      tc.items.forEach((it) => {
        const y = it.transform ? Math.round(it.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) { lines.push(line.join('')); line = []; }
        line.push(it.str);
        lastY = y;
      });
      if (line.length) lines.push(line.join(''));
      out.push(lines.join('\n'));
    }
    return out.join('\n\f\n');
  }

  /* ---------------- 문서 형식 확장 (DOCX · DOC · HWPX · XLSX · XLS) ----------------
     · 모든 변환은 브라우저 안에서만 (서버 저장·전송 없음)
     · DOCX/HWPX = ZIP + XML, XLSX/XLS = SheetJS(CDN), DOC = OLE(CFB) + 조각표
     · 라이브러리는 필요할 때만 CDN에서 불러온다
  ------------------------------------------------------------------ */
  const DOC_ACCEPT = '.pdf,.txt,.csv,.docx,.doc,.hwpx,.xlsx,.xls';
  const DOC_EXT_RE = /\.(pdf|txt|csv|docx|doc|hwpx|xlsx|xls)$/i;
  const DOC_FORMAT_LABEL = 'PDF·DOCX·DOC·HWPX·XLSX·XLS·TXT·CSV';
  const FFLATE_SRC = 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js';
  const XLSX_SRC = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
  const MAX_FILE_MB = 30;
  const UTF8_DEC = new TextDecoder('utf-8');
  const UTF16LE_DEC = new TextDecoder('utf-16le');
  const CP949_DEC = (function () {
    try { return new TextDecoder('euc-kr'); } catch (e) { return new TextDecoder('utf-8'); }
  })();
  const scriptLoads = {};

  function loadScriptOnce(src, ready, errMsg) {
    if (ready()) return Promise.resolve(true);
    if (scriptLoads[src]) return scriptLoads[src];
    scriptLoads[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => { try { ready(); } catch (e) { /* noop */ } resolve(true); };
      s.onerror = () => { delete scriptLoads[src]; reject(new Error(errMsg)); };
      document.head.appendChild(s);
    });
    return scriptLoads[src];
  }

  async function loadSheetJs() {
    await loadScriptOnce(XLSX_SRC, () => !!window.XLSX, 'Excel 라이브러리를 불러오지 못했습니다. 네트워크를 확인하세요.');
    if (!window.XLSX) throw new Error('Excel 라이브러리를 초기화하지 못했습니다.');
    return window.XLSX;
  }

  async function loadFflate() {
    await loadScriptOnce(FFLATE_SRC, () => !!window.fflate, '압축 해제 라이브러리를 불러오지 못했습니다. 네트워크를 확인하세요.');
    if (!window.fflate) throw new Error('압축 해제 라이브러리를 초기화하지 못했습니다.');
    return window.fflate;
  }

  /* ---- ZIP(OOXML·OWPML) 읽기: DecompressionStream 우선, 없으면 fflate ---- */
  function zipIndex(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const floor = Math.max(0, u8.length - 66000);
    for (let i = u8.length - 22; i >= floor; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP 구조를 찾지 못했습니다. 암호가 걸린 문서이거나, 확장자와 실제 형식이 다른 파일입니다.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    for (let i = 0; i < count; i++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const xlen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = UTF8_DEC.decode(u8.subarray(p + 46, p + 46 + nlen));
      entries.set(name, { method, csize, lho });
      p += 46 + nlen + xlen + clen;
    }
    return entries;
  }

  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function zipEntryBytes(u8, e) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(e.lho, true) !== 0x04034b50) throw new Error('ZIP 항목 헤더가 올바르지 않습니다.');
    const nlen = dv.getUint16(e.lho + 26, true);
    const xlen = dv.getUint16(e.lho + 28, true);
    const start = e.lho + 30 + nlen + xlen;
    const end = e.csize ? Math.min(start + e.csize, u8.length) : u8.length;
    const raw = u8.subarray(start, end);
    if (e.method === 0) return raw;
    if (e.method !== 8) throw new Error('지원하지 않는 ZIP 압축 방식입니다.');
    return inflateRaw(raw);
  }

  async function zipOpen(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (typeof DecompressionStream === 'function') {
      const entries = zipIndex(u8);
      return {
        names: () => Array.from(entries.keys()),
        has: (n) => entries.has(n),
        bytes: async (n) => {
          const e = entries.get(n);
          if (!e) throw new Error('문서 안에서 ' + n + ' 을(를) 찾지 못했습니다.');
          return zipEntryBytes(u8, e);
        }
      };
    }
    const ff = await loadFflate();
    let obj;
    try { obj = ff.unzipSync(u8); } catch (e) {
      throw new Error('문서 압축을 해제하지 못했습니다. 암호가 걸려 있거나 손상된 파일일 수 있습니다.');
    }
    return {
      names: () => Object.keys(obj),
      has: (n) => Object.prototype.hasOwnProperty.call(obj, n),
      bytes: async (n) => obj[n]
    };
  }

  /* ---- XML(OOXML·OWPML) → 평문: 문단=줄, 표 셀=탭 ---- */
  function decodeXmlEntities(s) {
    return s
      .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => {
        try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; }
      })
      .replace(/&#(\d+);/g, (m, d) => {
        try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return ''; }
      })
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }

  function xmlToText(xml) {
    let s = String(xml)
      .replace(/<\?[\s\S]*?\?>/g, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<w:p\b[^>]*\/>/gi, '\n')
      .replace(/<hp:p\b[^>]*\/>/gi, '\n');
    // 표: 셀 안의 마지막 문단은 줄바꿈 없이 셀 구분(탭)으로
    s = s.replace(/<\/(?:w|hp):p>\s*<\/(?:w|hp):tc>/gi, '\u0001');
    s = s.replace(/<\/(?:w|hp):tc>/gi, '\t');
    s = s.replace(/<\/(?:w|hp):tr>/gi, '\n');
    s = s.replace(/<\/(?:w|hp):p>/gi, '\n');
    s = s.replace(/<\/(?:a|w|hp):(?:hdr|ftr|sectPr)>/gi, '\n');
    s = s.replace(/<(?:w|hp):tab\b[^>]*\/>/gi, '\t');
    s = s.replace(/<(?:w|hp):br\b[^>]*\/>/gi, '\n');
    s = s.replace(/<\/(?:w|hp):tbl>/gi, '\n');
    s = s.replace(/<[^>]+>/g, '');
    s = decodeXmlEntities(s);
    return s
      .replace(/\u0001/g, '\t')
      .replace(/[ \t]+\t/g, '\t')
      .replace(/\t{3,}/g, '\t\t')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\u0000/g, '');
  }

  async function docxText(file) {
    const zip = await zipOpen(await file.arrayBuffer());
    if (!zip.has('word/document.xml')) {
      throw new Error('DOCX 본문(word/document.xml)이 없습니다. 암호가 걸린 문서이거나 실제로는 DOCX가 아닌 파일입니다.');
    }
    let out = xmlToText(UTF8_DEC.decode(await zip.bytes('word/document.xml')));
    // 각주·미주에 성분표가 들어간 경우 보강
    for (const n of ['word/footnotes.xml', 'word/endnotes.xml']) {
      if (!zip.has(n)) continue;
      const extra = xmlToText(UTF8_DEC.decode(await zip.bytes(n))).trim();
      if (extra) out += '\n' + extra;
    }
    return out;
  }

  async function hwpxText(file) {
    const zip = await zipOpen(await file.arrayBuffer());
    const names = zip.names()
      .filter((n) => /^Contents\/section[0-9]*\.xml$/i.test(n))
      .sort((a, b) => (parseInt((a.match(/(\d+)\.xml$/) || [0, '0'])[1], 10) - parseInt((b.match(/(\d+)\.xml$/) || [0, '0'])[1], 10)));
    if (!names.length) {
      throw new Error('HWPX 본문(Contents/section*.xml)을 찾지 못했습니다. 한글에서 다시 저장하거나 .docx·PDF로 올려 주세요.');
    }
    const parts = [];
    for (const n of names) parts.push(xmlToText(UTF8_DEC.decode(await zip.bytes(n))));
    return parts.join('\n\f\n');
  }

  /* ---- XLSX·XLS: SheetJS (모든 시트를 탭 구분 텍스트로) ---- */
  async function sheetText(file) {
    const lib = await loadSheetJs();
    const buf = await file.arrayBuffer();
    const wb = lib.read(new Uint8Array(buf), { type: 'array' });
    const parts = [];
    (wb.SheetNames || []).forEach((name) => {
      const ws = wb.Sheets[name];
      if (!ws) return;
      const csv = lib.utils.sheet_to_csv(ws, { FS: '\t', blankrows: false });
      if (csv && csv.trim()) parts.push(csv);
    });
    if (!parts.length) throw new Error('시트에서 텍스트를 찾지 못했습니다. 빈 문서이거나 암호가 걸려 있을 수 있습니다.');
    return parts.join('\n\f\n');
  }

  /* ---- DOC(Word 97-2003, OLE 복합문서): FIB + 조각표(pt) 기반 추출 ---- */
  const CFB_SIG = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

  function isCfb(u8) {
    for (let i = 0; i < 8; i++) { if (u8[i] !== CFB_SIG[i]) return false; }
    return true;
  }

  function cfbStreams(u8) {
    if (!isCfb(u8)) throw new Error('Word 97-2003(OLE) 형식이 아닙니다.');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const sec = 1 << dv.getUint16(0x1E, true);
    const mini = 1 << dv.getUint16(0x20, true);
    const dirStart = dv.getUint32(0x30, true);
    const miniCutoff = dv.getUint32(0x38, true);
    const miniFatStart = dv.getUint32(0x3C, true);
    const numMiniFat = dv.getUint32(0x40, true);
    const difatStart = dv.getUint32(0x44, true);
    const numDifat = dv.getUint32(0x48, true);
    const END = 0xFFFFFFFA;

    const sector = (i) => u8.subarray((i + 1) * sec, (i + 1) * sec + sec);
    const dvOf = (a) => new DataView(a.buffer, a.byteOffset, a.byteLength);

    const fatSectors = [];
    for (let i = 0; i < 109; i++) {
      const v = dv.getUint32(0x4C + i * 4, true);
      if (v >= END) break;
      fatSectors.push(v);
    }
    let cur = difatStart, guard = 0;
    while (numDifat && cur < END && guard++ < 4096) {
      const sdv = dvOf(sector(cur));
      const n = (sec / 4) - 1;
      for (let i = 0; i < n; i++) {
        const v = sdv.getUint32(i * 4, true);
        if (v >= END) break;
        fatSectors.push(v);
      }
      cur = sdv.getUint32(n * 4, true);
    }
    const fat = [];
    fatSectors.forEach((fs) => {
      const sdv = dvOf(sector(fs));
      for (let i = 0; i < sec / 4; i++) fat.push(sdv.getUint32(i * 4, true));
    });

    const chain = (start) => {
      const out = [];
      let c = start, g = 0;
      while (c < END && g++ < 1000000) {
        out.push(c);
        if (c >= fat.length) break;
        c = fat[c];
      }
      return out;
    };
    const readStream = (start, size) => {
      const parts = chain(start).map(sector);
      const total = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      parts.forEach((p) => { total.set(p, o); o += p.length; });
      return total.subarray(0, Math.min(size, total.length));
    };

    const dirData = readStream(dirStart, 1 << 24);
    const entries = [];
    for (let off = 0; off + 128 <= dirData.length; off += 128) {
      const e = dirData.subarray(off, off + 128);
      const edv = dvOf(e);
      const nlen = edv.getUint16(64, true);
      const name = nlen > 2 ? UTF16LE_DEC.decode(e.subarray(0, Math.min(nlen - 2, 62))) : '';
      entries.push({
        name,
        type: e[66],
        start: edv.getUint32(116, true),
        size: edv.getUint32(120, true)
      });
    }
    const root = entries.find((e) => e.type === 5);
    const ministream = root ? readStream(root.start, root.size) : new Uint8Array(0);
    const minifat = [];
    if (numMiniFat) {
      const mf = readStream(miniFatStart, numMiniFat * sec);
      const mdv = dvOf(mf);
      for (let i = 0; i + 4 <= mf.length; i += 4) minifat.push(mdv.getUint32(i, true));
    }
    const readMini = (start, size) => {
      const parts = [];
      let c = start, g = 0;
      while (c < END && g++ < 1000000) {
        parts.push(ministream.subarray(c * mini, c * mini + mini));
        if (c >= minifat.length) break;
        c = minifat[c];
      }
      const total = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      parts.forEach((p) => { total.set(p, o); o += p.length; });
      return total.subarray(0, Math.min(size, total.length));
    };

    const streams = new Map();
    entries.forEach((e) => {
      if (e.type !== 2) return;
      streams.set(e.name, e.size < miniCutoff ? readMini(e.start, e.size) : readStream(e.start, e.size));
    });
    return streams;
  }

  function cleanWordText(raw) {
    let s = '';
    for (const ch of String(raw)) {
      const o = ch.charCodeAt(0);
      if (o === 0x0D || o === 0x0B || o === 0x0C) s += '\n';
      else if (o === 0x07) s += '\t';
      else if (o === 0x1E || o === 0x1F || o === 0x1C || o === 0x1D || o === 0x00) s += '';
      else s += ch;
    }
    // 필드 코드(\x13 지시문 \x14 결과 \x15)에서 결과만 남긴다
    let out = '';
    let depth = 0;
    for (const ch of s) {
      if (ch === '\u0013') { depth++; continue; }
      if (ch === '\u0014') continue;
      if (ch === '\u0015') { depth = Math.max(0, depth - 1); continue; }
      if (depth) continue;
      out += ch;
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  }

  function docBinaryText(u8) {
    const streams = cfbStreams(u8);
    const wd = streams.get('WordDocument');
    if (!wd || wd.length < 0x200) throw new Error('WordDocument 스트림이 없습니다. Word 문서가 아니거나 손상된 파일입니다.');
    const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    const ident = dv.getUint16(0, true);
    const flags = dv.getUint16(0x0A, true);
    if (ident === 0xA5DC) throw new Error('Word 95 이전 형식입니다. Word에서 "다른 이름으로 저장 → Word 문서(.docx)"로 변환해 올려 주세요.');
    if (ident !== 0xA5EC) throw new Error('Word 97-2003 문서 헤더를 찾지 못했습니다. 확장자만 .doc인 파일일 수 있습니다.');
    if (flags & 0x0100) throw new Error('암호가 설정된 문서입니다. Word에서 암호를 해제하거나 PDF로 저장해 올려 주세요.');

    const fExtChar = !!(flags & 0x1000);
    const whichTbl = (flags & 0x0200) ? '1Table' : '0Table';
    const fcMin = dv.getUint32(0x18, true);
    const ccpText = dv.getInt32(0x4C, true) || 0;
    const table = streams.get(whichTbl);
    let text = '';

    const fcClx = dv.getUint32(0x01A2, true);
    const lcbClx = dv.getUint32(0x01A6, true);
    if (table && lcbClx && fcClx + lcbClx <= table.length) {
      const tdv = new DataView(table.buffer, table.byteOffset, table.byteLength);
      let p = fcClx;
      const end = fcClx + lcbClx;
      let pcdt = null;
      let guard = 0;
      while (p < end && guard++ < 1000) {
        const t = table[p];
        if (t === 0x01) p += 3 + tdv.getInt16(p + 1, true);          // Prc (속성 묶음) 건너뛰기
        else if (t === 0x02) {                                        // Pcdt (조각표)
          const lcb = tdv.getUint32(p + 1, true);
          if (p + 5 + lcb > table.length) break;
          pcdt = table.subarray(p + 5, p + 5 + lcb);
          break;
        } else break;
      }
      if (pcdt && pcdt.length >= 16) {
        const pdv = new DataView(pcdt.buffer, pcdt.byteOffset, pcdt.byteLength);
        const n = Math.floor((pcdt.length - 4) / 12);
        const base = 4 * (n + 1);
        for (let i = 0; i < n; i++) {
          const cch = pdv.getUint32((i + 1) * 4, true) - pdv.getUint32(i * 4, true);
          if (cch <= 0 || cch > 0x4000000) continue;
          const fcRaw = pdv.getUint32(base + i * 8 + 2, true);
          const compressed = !!(fcRaw & 0x40000000);
          const off = compressed ? (fcRaw & 0x3FFFFFFF) / 2 : fcRaw;
          if (off + (compressed ? cch : cch * 2) > wd.length) continue;
          let piece;
          if (compressed) piece = CP949_DEC.decode(wd.subarray(off, off + cch));
          else piece = UTF16LE_DEC.decode(wd.subarray(off, off + cch * 2));
          text += piece.length > cch ? piece.slice(0, cch) : piece;
        }
      }
    }
    if (!text && ccpText > 0 && fcMin < wd.length) {
      const bytes = fExtChar ? wd.subarray(fcMin, fcMin + ccpText * 2) : wd.subarray(fcMin, fcMin + ccpText);
      text = fExtChar ? UTF16LE_DEC.decode(bytes) : CP949_DEC.decode(bytes);
      if (text.length > ccpText) text = text.slice(0, ccpText);
    }
    return cleanWordText(text);
  }

  function printableRuns(str) {
    const chunks = [];
    let cur = '';
    for (const ch of String(str)) {
      const o = ch.codePointAt(0);
      const ok = (o >= 0x20 && o <= 0x7E) || (o >= 0xAC00 && o <= 0xD7A3) || (o >= 0x3131 && o <= 0x318F) ||
        o === 0x00B7 || o === 0x3000 || o === 0x2022 || (o >= 0x2010 && o <= 0x201F) || (o >= 0x2030 && o <= 0x203B) ||
        o === 0x2103 || o === 0x2109 || (o >= 0x2460 && o <= 0x24FF);
      if (ok) cur += ch;
      else {
        if (cur.length >= 4) chunks.push(cur);
        cur = '';
      }
    }
    if (cur.length >= 4) chunks.push(cur);
    return chunks.join('\n');
  }

  function textScore(s) {
    if (!s) return -1;
    const hangul = (s.match(/[\uAC00-\uD7A3]/g) || []).length;
    const latin = (s.match(/[A-Za-z]/g) || []).length;
    const cas = /(?:CAS|cas)\s*(?:No|NO|번호|#)?[^\n]{0,12}\d{2,7}-\d{2}-\d/i.test(s) ? 400 : 0;
    return hangul * 3 + latin + cas;
  }

  function docHeuristicText(u8) {
    const even = u8.subarray(0, u8.length - (u8.length % 2));
    const odd = u8.subarray(1, u8.length - ((u8.length - 1) % 2));
    const cands = [printableRuns(UTF16LE_DEC.decode(even)), printableRuns(UTF16LE_DEC.decode(odd)), printableRuns(CP949_DEC.decode(u8))];
    let best = '';
    let score = -1;
    cands.forEach((c) => {
      const s = textScore(c);
      if (s > score) { score = s; best = c; }
    });
    return best;
  }

  /* ---- .doc 확장자지만 RTF·HTML로 저장된 파일(국내 양식에서 흔함) ---- */
  function rtfText(u8) {
    const src = CP949_DEC.decode(u8);
    let out = '';
    let i = 0;
    let depth = 0;
    let skipDepth = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '{') {
        depth++;
        if (skipDepth === 0 && src.slice(i + 1, i + 3) === '\\*') skipDepth = depth;
        i++;
        continue;
      }
      if (ch === '}') {
        if (skipDepth && depth === skipDepth) skipDepth = 0;
        depth = Math.max(0, depth - 1);
        i++;
        continue;
      }
      if (skipDepth) { i++; continue; }
      if (ch === '\\') {
        const hb = /^\\'([0-9a-fA-F]{2})/.exec(src.slice(i));
        if (hb) {
          const bytes = [];
          let j = i;
          while (j < src.length) {
            const hm = /^\\'([0-9a-fA-F]{2})/.exec(src.slice(j));
            if (!hm) break;
            bytes.push(parseInt(hm[1], 16));
            j += hm[0].length;
          }
          out += CP949_DEC.decode(new Uint8Array(bytes));
          i = j;
          continue;
        }
        const sym = /^\\([{}\\])/.exec(src.slice(i));
        if (sym) { out += sym[1]; i += 2; continue; }
        const m = /^\\([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(src.slice(i));
        if (m) {
          const word = m[1];
          if (word === 'par' || word === 'line' || word === 'sect' || word === 'page' || word === 'row') out += '\n';
          else if (word === 'tab' || word === 'cell') out += '\t';
          else if (word === 'u' && m[2]) {
            const code = ((parseInt(m[2], 10) % 65536) + 65536) % 65536;
            out += String.fromCharCode(code);
            i += m[0].length;
            if (src[i] === '?') i++;
            continue;
          }
          i += m[0].length;
          continue;
        }
        i += 1;
        continue;
      }
      if (ch === '\r' || ch === '\n') { i++; continue; }
      out += ch;
      i++;
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  }

  function htmlToText(u8) {
    const src = decodeTextBytes(u8);
    try {
      const doc = new DOMParser().parseFromString(src, 'text/html');
      doc.querySelectorAll('td,th').forEach((c) => c.appendChild(doc.createTextNode('\t')));
      doc.querySelectorAll('tr,li,h1,h2,h3,h4,h5,h6,p,div,br').forEach((el) => el.appendChild(doc.createTextNode('\n')));
      const body = doc.body ? doc.body.textContent : doc.documentElement.textContent;
      return (body || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    } catch (e) {
      return src.replace(/<[^>]+>/g, ' ');
    }
  }

  function plainLen(s) {
    return String(s || '').replace(/[\s\u0000]/g, '').length;
  }

  async function docText(file) {
    const u8 = new Uint8Array(await file.arrayBuffer());
    const head = UTF8_DEC.decode(u8.subarray(0, 1024));
    if (/^\s*\{\\rtf/i.test(head)) return rtfText(u8);
    if (/^\s*<(?:!doctype|html|\?xml|table|p\b)/i.test(head)) return htmlToText(u8);
    if (!isCfb(u8)) {
      throw new Error('.doc(Word 97-2003) 형식이 아닙니다. 확장자만 .doc인 파일이면 Word에서 .docx로 저장해 올려 주세요.');
    }
    let text = '';
    let failure = null;
    try { text = docBinaryText(u8); } catch (e) { failure = e; }
    if (plainLen(text) >= 60) return text;
    const alt = docHeuristicText(u8);
    if (textScore(alt) > textScore(text)) return alt;
    if (text) return text;
    throw failure || new Error('문서에서 텍스트를 찾지 못했습니다. Word에서 .docx로 저장해 다시 시도하세요.');
  }

  /* ---- TXT·CSV: BOM·UTF-8·CP949 자동 판별 ---- */
  function decodeTextBytes(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return UTF8_DEC.decode(u8.subarray(3));
    if (u8[0] === 0xFF && u8[1] === 0xFE) return UTF16LE_DEC.decode(u8.subarray(2));
    if (u8[0] === 0xFE && u8[1] === 0xFF) {
      try { return new TextDecoder('utf-16be').decode(u8.subarray(2)); } catch (e) { /* noop */ }
    }
    const s = UTF8_DEC.decode(u8);
    const bad = (s.match(/\uFFFD/g) || []).length;
    if (bad > 2) {
      const k = CP949_DEC.decode(u8);
      if ((k.match(/\uFFFD/g) || []).length < bad) return k;
    }
    return s;
  }

  function docExt(name) {
    const e = (String(name).match(/\.([a-z0-9]+)$/i) || [null, ''])[1];
    return e ? e.toUpperCase() : '';
  }

  async function extractText(file) {
    const name = String(file.name || '').toLowerCase();
    if (/\.pdf$/.test(name)) return pdfText(file);
    if (/\.docx$/.test(name)) return docxText(file);
    if (/\.doc$/.test(name)) return docText(file);
    if (/\.hwpx$/.test(name)) return hwpxText(file);
    if (/\.xlsx?$/.test(name)) return sheetText(file);
    return decodeTextBytes(await file.arrayBuffer());
  }

  const SECTION_NAMES = {
    1: /(?:^|\n)\s*(?:1\s*[.．]\s*화학제품과\s*회사|SECTION\s*1\b|1\.\s*Identification)/i,
    2: /(?:^|\n)\s*(?:2\s*[.．]\s*유해성?\s*[·ㆍ\/]?\s*위험성|SECTION\s*2\b|2\.\s*Hazard)/i,
    3: /(?:^|\n)\s*(?:3\s*[.．]\s*구성\s*성분|SECTION\s*3\b|3\.\s*Composition)/i,
    4: /(?:^|\n)\s*(?:4\s*[.．]\s*응급\s*조치|SECTION\s*4\b|4\.\s*First)/i,
    8: /(?:^|\n)\s*(?:8\s*[.．]\s*노출\s*방지|SECTION\s*8\b|8\.\s*Exposure)/i,
    9: /(?:^|\n)\s*(?:9\s*[.．]\s*물리\s*[·ㆍ]?\s*화학적|SECTION\s*9\b|9\.\s*Physical)/i,
    15: /(?:^|\n)\s*(?:15\s*[.．]\s*법적\s*규제|SECTION\s*15\b|15\.\s*Regulatory)/i,
    16: /(?:^|\n)\s*(?:16\s*[.．]\s*그\s*밖|SECTION\s*16\b|16\.\s*Other)/i
  };

  function section(text, n, nextN) {
    const a = SECTION_NAMES[n], b = SECTION_NAMES[nextN];
    const m = a ? a.exec(text) : null;
    if (!m) return '';
    const start = m.index + m[0].length;
    let end = text.length;
    if (b) {
      const rest = text.slice(start);
      const m2 = b.exec(rest);
      if (m2) end = start + m2.index;
    }
    return text.slice(start, Math.min(end, start + 4000)).trim();
  }

  function parseMsds(text, fileName) {
    const res = { fileName, product: '', items: [], sec2: '', sec8: '', sec15: '', chars: text.length, error: '' };

    const pm = text.match(/(?:제품\s*(?:명|이름)|상품명|Product\s*(?:name|identifier))\s*[:：]?\s*([^\n]{2,90})/i);
    if (pm) res.product = pm[1].replace(/\s{2,}/g, ' ').trim().slice(0, 80);
    if (!res.product) res.product = fileName.replace(DOC_EXT_RE, '');

    const s3 = section(text, 3, 4) || text;
    const s2 = section(text, 2, 3);
    const s8 = section(text, 8, 9);
    const s15 = section(text, 15, 16);

    res.sec2 = (s2 || '').slice(0, 900);
    res.sec8 = (s8 || '').slice(0, 900);
    res.sec15 = (s15 || '').slice(0, 900);

    // CAS 기반 구성성분 추출
    const lines = s3.split('\n');
    const seen = new Set();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const casses = line.match(/\d{2,7}-\d{2}-\d/g);
      if (!casses) continue;
      for (const cas of casses) {
        if (seen.has(cas)) continue;
        seen.add(cas);
        // 이름: 같은 줄에서 CAS 앞부분, 없으면 이전 줄
        let name = line.slice(0, line.indexOf(cas))
          .replace(/[|│┃]/g, ' ')
          .replace(/\d+(\.\d+)?\s*%/g, ' ')
          .replace(/\s{2,}/g, ' ')
          .trim();
        // 열 구분용으로 붙은 꼬리 숫자만 제거 (2-부톡시에탄올 같은 위치번호는 유지)
        name = name.replace(/(?:\s+\d+(\.\d+)?)+\s*$/, '')
          .replace(/^[-–:：·ㆍ,*†\s]+/, '')
          .replace(/[-–:：·ㆍ,*†\s]+$/, '')
          .trim();
        if (name.length < 2 || /^[A-Za-z]{0,1}$/.test(name)) {
          const prev = (lines[i - 1] || '').replace(/[|│┃]/g, ' ').replace(/\s{2,}/g, ' ').trim();
          if (prev && prev.length > 1 && !/\d{2,7}-\d{2}-\d/.test(prev)) name = prev.slice(0, 60);
        }
        // 함유량: CAS 뒤쪽 숫자 → "%" 표기 → 다음 줄 순서로 탐색
        let pct = null;
        const after = line.slice(line.indexOf(cas) + cas.length);
        const pmAfter = after.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
        const pmAll = line.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
        const pmTail = after.match(/(\d{1,3}(?:\.\d+)?)/);
        if (pmAfter) pct = pmAfter[1];
        else if (pmAll) pct = pmAll[1];
        else if (pmTail) pct = pmTail[1];
        else {
          const nx = (lines[i + 1] || '').trim();
          const pm3 = nx.match(/^(\d{1,3}(?:\.\d+)?)\s*%?$/);
          if (pm3) pct = pm3[1];
        }
        res.items.push({ name: name || cas, cas, pct });
      }
    }

    if (!res.items.length) {
      if (text.replace(/\s/g, '').length < 200) {
        res.error = '텍스트가 거의 없는 PDF입니다(스캔 이미지). OCR 없이는 구성성분을 추출할 수 없습니다.';
      } else {
        res.error = 'Section 3(구성성분)에서 CAS 번호를 찾지 못했습니다. MSDS 원본 표기를 확인하거나 물질명으로 직접 조회하세요.';
      }
    }
    return res;
  }

  async function handleFiles(fileList) {
    const all = Array.from(fileList || []);
    const files = all.filter((f) => DOC_EXT_RE.test(f.name));
    const skipped = all.filter((f) => !DOC_EXT_RE.test(f.name));
    if (!files.length) { toast(DOC_FORMAT_LABEL + ' 파일만 지원합니다.', 'warn'); return; }
    if (skipped.length) {
      const hwp = skipped.filter((f) => /\.hwp$/i.test(f.name));
      const rest = skipped.filter((f) => !/\.hwp$/i.test(f.name));
      if (hwp.length) toast('구형 한글(.hwp) 파일은 한글에서 "다른 이름으로 저장 → HWPX" 또는 PDF로 저장해 올려 주세요: ' + hwp.slice(0, 2).map((f) => f.name).join(', '), 'warn');
      if (rest.length) toast(rest.length + '개 파일은 지원하지 않는 형식이라 건너뛰었습니다: ' + rest.slice(0, 3).map((f) => f.name).join(', '), 'warn');
    }
    switchMode('msds');
    $('chemIdle').classList.add('hidden');
    $('chemReport').classList.remove('hidden');
    $('chemTableBlock').classList.add('hidden');
    $('chemCards').innerHTML = '';
    $('chemFooter').classList.add('hidden');
    $('chemSummary').innerHTML = '';
    $('chemMsdsResult').innerHTML = `<div class="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600 flex items-center gap-2">
      <span class="inline-block w-4 h-4 rounded-full border-2 border-amber-500 border-t-transparent animate-spin"></span>
      ${files.length}개 파일에서 텍스트를 추출하는 중…</div>`;
    // 같은 이름의 파일은 교체, 새 파일은 추가 (여러 파일을 나눠 선택해도 누적)
    files.forEach((f) => { state.files = (state.files || []).filter((x) => x.fileName !== f.name); });

    for (const f of files) {
      try {
        if (f.size > MAX_FILE_MB * 1024 * 1024) {
          throw new Error(MAX_FILE_MB + 'MB가 넘는 파일은 처리하지 않습니다. MSDS의 구성성분(Section 3) 부분만 남겨 저장한 뒤 올려 주세요.');
        }
        const text = await extractText(f);
        const parsed = parseMsds(text, f.name);
        parsed.fmt = docExt(f.name);
        state.files.push(parsed);
      } catch (e) {
        state.files.push({ fileName: f.name, product: f.name, items: [], sec2: '', sec8: '', sec15: '', fmt: docExt(f.name), error: (e && e.message) || '파일을 읽지 못했습니다.' });
      }
    }
    renderMsds();
  }

  function renderMsds() {
    const fs = state.files || [];
    const total = fs.reduce((n, f) => n + f.items.length, 0);
    const okFiles = fs.filter((f) => f.items.length).length;
    const rows = fs.map((f, fi) => `
      <div class="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div class="px-3.5 py-2.5 bg-slate-50 border-b border-slate-100 flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[12.5px] font-bold text-navy-900 truncate">${esc(f.product || f.fileName)}</p>
            <p class="text-[10.5px] text-slate-500 truncate">${f.fmt ? `<span class="inline-block mr-1 px-1 rounded border border-slate-300 text-slate-500 font-semibold">${esc(f.fmt)}</span>` : ''}${esc(f.fileName)} · ${f.items.length}개 성분${f.chars ? ' · ' + f.chars.toLocaleString() + '자 추출' : ''}</p>
          </div>
          ${f.items.length ? badge(f.items.length + '성분', 'ok') : badge('추출 실패', 'mid')}
        </div>
        ${f.error ? `<div class="px-3.5 py-2.5 text-[11.5px] text-amber-900 bg-amber-50">${esc(f.error)}</div>` : ''}
        ${f.items.length ? `<div class="p-3 space-y-2">
          <div class="overflow-x-auto">
            <table class="w-full text-[11.5px]">
              <thead><tr class="text-slate-500 text-left">
                <th class="py-1 pr-2 w-7"><input type="checkbox" checked onchange="HC.toggleFileAll(${fi}, this.checked)" class="accent-amber-500"></th>
                <th class="py-1 pr-2">물질명</th><th class="py-1 pr-2">CAS No.</th><th class="py-1 pr-2">함유량(%)</th>
              </tr></thead>
              <tbody>${f.items.map((it, ii) => `<tr class="border-t border-slate-100">
                <td class="py-1 pr-2"><input type="checkbox" class="chem-item-check accent-amber-500" data-fi="${fi}" data-ii="${ii}" checked></td>
                <td class="py-1 pr-2 font-medium text-navy-900">${esc(it.name)}</td>
                <td class="py-1 pr-2 mono">${esc(it.cas)}</td>
                <td class="py-1 pr-2 mono">${esc(it.pct == null ? '—' : it.pct)}</td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
          <div class="grid gap-2 sm:grid-cols-3">
            ${f.sec2 ? `<details class="rounded-lg border border-slate-200"><summary class="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">Section 2 유해성·위험성</summary><div class="chem-sec">${esc(f.sec2)}</div></details>` : ''}
            ${f.sec8 ? `<details class="rounded-lg border border-slate-200"><summary class="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">Section 8 노출방지</summary><div class="chem-sec">${esc(f.sec8)}</div></details>` : ''}
            ${f.sec15 ? `<details class="rounded-lg border border-slate-200"><summary class="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">Section 15 법적 규제</summary><div class="chem-sec">${esc(f.sec15)}</div></details>` : ''}
          </div>
        </div>` : ''}
      </div>`).join('');

    $('chemMsdsResult').innerHTML = `
      <div class="rounded-xl border border-slate-200 bg-white p-4 print-hide">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-bold text-navy-900">MSDS 분석 결과</span>
            ${badge(`파일 ${fs.length}건`, 'info')}
            ${badge(`성분 ${total}개`, total ? 'ok' : 'mid')}
            <span class="text-[11px] text-slate-500">${okFiles}/${fs.length}건에서 구성성분 추출</span>
          </div>
          <div class="flex gap-1.5">
            <button type="button" onclick="HC.lookupChecked()" class="px-3 py-2 rounded-lg bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white text-[11.5px] font-bold shadow-sm transition">선택 성분 일괄 규제조회</button>
            <button type="button" onclick="HC.useNamesOnly()" class="px-3 py-2 rounded-lg border border-slate-300 text-slate-700 hover:border-amber-400 text-[11.5px] font-semibold transition">파일 삭제</button>
          </div>
        </div>
        <p class="text-[10.5px] text-slate-500 mt-1.5">추출은 자동 파싱 결과입니다. 함량·성분명이 원본과 다른 경우 체크를 해제하고 직접 조회하세요. 파일은 브라우저에서만 처리되며 서버로 전송되지 않습니다.</p>
      </div>
      <div class="mt-2.5 space-y-2.5">${rows}</div>`;
    $('chemActions') && renderActions();
  }

  function toggleFileAll(fi, on) {
    document.querySelectorAll(`.chem-item-check[data-fi="${fi}"]`).forEach((cb) => { cb.checked = on; });
  }

  function useNamesOnly() {
    state.files = [];
    $('chemMsdsResult').innerHTML = '';
    $('chemDrop').classList.add('hidden');
    $('chemIdle').classList.remove('hidden');
    $('chemReport').classList.add('hidden');
  }

  function lookupChecked() {
    const picked = [];
    document.querySelectorAll('.chem-item-check').forEach((cb) => {
      if (!cb.checked) return;
      const f = state.files[+cb.dataset.fi], it = f && f.items[+cb.dataset.ii];
      if (!it) return;
      picked.push({ name: it.name, cas: it.cas, pct: it.pct, file: f.fileName, product: f.product || '' });
    });
    if (!picked.length) { toast('조회할 성분을 선택해 주세요.', 'warn'); return; }
    // CAS 우선, 없으면 이름
    const items = picked.map((p) => ({ cas: p.cas || undefined, name: p.name, pct: p.pct, file: p.file, product: p.product }));
    search(items, 'msds');
  }

  /* ---------------- Supabase history ---------------- */
  function initSupabase() {
    try {
      if (!window.supabase || !window.supabase.createClient) return;
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
      });
      sb.auth.getSession().then(({ data }) => {
        state.session = (data && data.session) || null;
        renderAuth(); renderActions();
        if (state.session) loadHistory();
      });
      sb.auth.onAuthStateChange((evt, session) => {
        state.session = session;
        setTimeout(() => { renderAuth(); renderActions(); if (session) loadHistory(); else state.history = []; }, 0);
      });
      // 게시판 모듈이 회원 등급을 읽어오면 배지를 다시 그린다
      document.addEventListener('hse:role', () => { renderAuth(); renderActions(); });
    } catch (e) { /* 로그인 없이도 동작 */ }
  }

  /* 카카오 로그인 사용자는 이메일이 없을 수 있어 닉네임/이름을 우선 쓴다. */
  function userName(u) {
    if (!u) return '';
    const m = u.user_metadata || {};
    return m.name || m.preferred_username || m.full_name || m.nickname || m.user_name || m.username || u.email || '카카오 사용자';
  }
  function userPic(u) {
    const m = (u && u.user_metadata) || {};
    return m.avatar_url || m.picture || m.profile_image_url || '';
  }

  function renderAuth() {
    const bar = $('chemAuthBar');
    if (!bar) return;
    if (state.session && state.session.user) {
      const u = state.session.user;
      const pic = userPic(u);
      const role = (window.HB && HB.role) ? HB.role() : null;
      const badge = (window.HB && HB.roleBadgeHtml) ? HB.roleBadgeHtml(role) : '';
      const blocked = role === 'pending' || role === 'suspended';
      bar.innerHTML = `<span class="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
          ${pic ? `<img src="${esc(pic)}" alt="" class="w-4 h-4 rounded-full object-cover border border-emerald-200" referrerpolicy="no-referrer">` : '✓'} ${esc(userName(u))}</span>
        ${badge}
        <span class="text-slate-400">·</span><span class="text-slate-500">${blocked ? (role === 'suspended' ? '이용이 정지되어 이력 저장이 제한됩니다' : '가입 승인 대기 중 — 승인 후 이력 저장 가능') : '조회·MSDS 이력이 계정에 저장됩니다'}</span>`;
    } else {
      bar.innerHTML = `<span class="text-slate-600">로그인하면 조회·MSDS 분석 이력이 개인 계정에 저장됩니다.</span>
        <button type="button" onclick="HC.kakaoLogin()" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-[#3C1E1E] hover:brightness-95 transition whitespace-nowrap" style="background:#FEE500">💬 카카오로 로그인</button>
        <button type="button" onclick="HC.login()" class="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-semibold transition whitespace-nowrap">이메일 로그인</button>`;
    }
  }

  function kakaoLogin() {
    if (window.HB && HB.kakaoLogin) HB.kakaoLogin();
    else toast('게시판 탭에서 카카오 로그인을 시도해 주세요.', 'warn');
  }

  function login() {
    if (window.HB && HB.openAuth) HB.openAuth('login');
    else toast('게시판 탭에서 로그인해 주세요.', 'warn');
  }

  function titleForCurrent() {
    const rs = state.results || [];
    const names = rs.slice(0, 3).map((r) => (r.compound && r.compound.ko) || r.input);
    const kind = state.lastInputType === 'msds' ? 'MSDS 분석' : '물질 조회';
    const fnames = (state.files || []).map((f) => f.fileName).slice(0, 2).join(', ');
    const head = names.join(', ') + (rs.length > 3 ? ` 외 ${rs.length - 3}종` : '');
    return `${kind} · ${head}${state.lastInputType === 'msds' && fnames ? ` (${fnames})` : ''}`.slice(0, 180);
  }

  async function saveCurrent() {
    if (!state.session) { login(); return; }
    const myRole = (window.HB && HB.role) ? HB.role() : null;
    if (myRole === 'pending' || myRole === 'suspended') {
      toast(myRole === 'suspended' ? '이용이 정지된 계정이라 이력을 저장할 수 없습니다.' : '가입 승인 대기 중입니다. 최고 관리자 승인 후 이력을 저장할 수 있습니다.', 'warn');
      return;
    }
    if (!(state.results || []).length) return;
    const key = JSON.stringify([state.lastQueryItems, state.lastInputType]);
    if (state.savedKey === key) { toast('이미 저장된 조회입니다.', 'warn'); return; }
    try {
      const payload = {
        title: titleForCurrent(),
        input_type: state.lastInputType === 'msds' ? 'msds' : 'text',
        query_items: state.lastQueryItems,
        results: { results: state.results, meta: state.meta, counts: state.counts, files: (state.files || []).map((f) => ({ fileName: f.fileName, product: f.product, sec2: f.sec2, sec8: f.sec8, sec15: f.sec15 })) }
      };
      const { data, error } = await sb.from('chem_reports').insert(payload).select('id').single();
      if (error) throw error;
      state.savedKey = key;
      toast('내 이력에 저장했습니다. (ID ' + String(data.id).slice(0, 8) + ')', 'ok');
      loadHistory();
    } catch (e) {
      const m = (e && e.message) || '';
      if (/relation .*chem_reports.* does not exist|schema cache/i.test(m)) {
        toast('이력 테이블(chem_reports)이 아직 없습니다. 관리자에게 SQL 적용을 요청하세요.', 'error');
      } else if (/row-level security/i.test(m)) {
        toast('저장 권한이 없습니다. 다시 로그인해 주세요.', 'error');
      } else {
        toast('저장 실패: ' + m, 'error');
      }
    }
  }

  async function loadHistory() {
    if (!sb || !state.session) return;
    try {
      const { data, error } = await sb.from('chem_reports')
        .select('id,title,input_type,created_at,query_items')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      state.history = data || [];
      if ($('chemHistoryPanel')) paintHistory();
    } catch (e) {
      state.history = [];
      if ($('chemHistoryPanel')) paintHistory('이력을 불러오지 못했습니다: ' + ((e && e.message) || ''));
    }
  }

  function toggleHistory() {
    if (!state.session) { login(); return; }
    let p = $('chemHistoryPanel');
    if (p) { p.remove(); return; }
    p = document.createElement('div');
    p.id = 'chemHistoryPanel';
    p.className = 'print-hide mt-3 rounded-xl border border-slate-200 bg-white overflow-hidden';
    $('chemBody').insertBefore(p, $('chemReport'));
    if (!state.history.length) loadHistory();
    paintHistory();
  }

  function paintHistory(err) {
    const p = $('chemHistoryPanel');
    if (!p) return;
    if (err) { p.innerHTML = `<div class="p-3 text-[11.5px] text-rose-700 bg-rose-50">${esc(err)}</div>`; return; }
    const rows = (state.history || []).map((h) => `
      <li class="flex items-center justify-between gap-2 px-3.5 py-2.5 border-t border-slate-100 hover:bg-slate-50">
        <button type="button" class="text-left min-w-0 flex-1" onclick="HC.openHistory('${esc(h.id)}')">
          <span class="block text-[12px] font-semibold text-navy-900 truncate">${esc(h.title)}</span>
          <span class="block text-[10.5px] text-slate-500">${esc(fmtDate(h.created_at))} · ${h.input_type === 'msds' ? 'MSDS' : '텍스트'} · ${(h.query_items || []).length}개 입력</span>
        </button>
        <button type="button" class="shrink-0 text-[10.5px] px-2 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50" onclick="HC.deleteHistory('${esc(h.id)}')">삭제</button>
      </li>`).join('');
    p.innerHTML = `
      <div class="px-3.5 py-2.5 bg-slate-50 flex items-center justify-between">
        <span class="text-[12px] font-bold text-navy-900">📂 내 조회 이력 <span class="text-slate-500 font-normal">(${(state.history || []).length})</span></span>
        <button type="button" onclick="HC.toggleHistory()" class="text-[11px] text-slate-500 hover:text-orange-600">닫기 ✕</button>
      </div>
      ${rows ? `<ul>${rows}</ul>` : '<div class="p-4 text-[11.5px] text-slate-500">저장된 이력이 없습니다. 조회 후 「💾 내 이력에 저장」을 눌러 주세요.</div>'}`;
  }

  async function openHistory(id) {
    try {
      const { data, error } = await sb.from('chem_reports').select('*').eq('id', id).single();
      if (error) throw error;
      const r = data.results || {};
      state.results = r.results || [];
      state.meta = r.meta || null;
      state.counts = r.counts || null;
      state.lastInputType = data.input_type || 'text';
      state.view = state.lastInputType === 'msds' ? 'file' : 'all';
      state.lastQueryItems = data.query_items || [];
      state.files = (r.files || []).map((f) => ({ ...f, items: [], chars: 0 }));
      state.savedKey = JSON.stringify([state.lastQueryItems, state.lastInputType]);
      $('chemIdle').classList.add('hidden');
      $('chemReport').classList.remove('hidden');
      $('chemMsdsResult').innerHTML = '';
      if (state.files.length) {
        $('chemMsdsResult').innerHTML = `<div class="rounded-xl border border-slate-200 bg-white p-3.5 print-hide">
          <p class="text-[12px] font-bold text-navy-900">저장된 MSDS 분석 (파일 ${state.files.length}건)</p>
          <ul class="mt-1.5 text-[11.5px] text-slate-600">${state.files.map((f) => `<li>· ${esc(f.product || f.fileName)} — ${esc(f.fileName)}${f.sec2 ? ' (Section 2·8·15 요약 저장)' : ''}</li>`).join('')}</ul>
        </div>`;
      }
      renderResults();
      $('chemReport').scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('저장된 조회 결과를 불러왔습니다.', 'ok');
    } catch (e) {
      toast('이력을 불러오지 못했습니다: ' + ((e && e.message) || ''), 'error');
    }
  }

  async function deleteHistory(id) {
    if (!confirm('이 이력을 삭제할까요? 되돌릴 수 없습니다.')) return;
    try {
      const { error } = await sb.from('chem_reports').delete().eq('id', id);
      if (error) throw error;
      state.history = (state.history || []).filter((h) => h.id !== id);
      paintHistory();
      toast('삭제되었습니다.', 'ok');
    } catch (e) {
      toast('삭제 실패: ' + ((e && e.message) || ''), 'error');
    }
  }

  return {
    boot, search, openCard, downloadCsv, printReport,
    handleFiles, toggleFileAll, lookupChecked, useNamesOnly, setView,
    saveCurrent, toggleHistory, openHistory, deleteHistory, login, kakaoLogin
  };
})();
window.HC = HC;
document.addEventListener('DOMContentLoaded', function () {
  // 패널이 준비된 뒤 부팅 (다른 탭 모듈과 충돌 없이)
  var t = setInterval(function () {
    if (document.getElementById('chemRoot')) { clearInterval(t); try { HC.boot(); } catch (e) { console.error(e); } }
  }, 60);
  setTimeout(function () { clearInterval(t); }, 4000);
});
if (document.readyState !== 'loading') {
  setTimeout(function () { if (document.getElementById('chemRoot')) { try { HC.boot(); } catch (e) { console.error(e); } } }, 0);
}
