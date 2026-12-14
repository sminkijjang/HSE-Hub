/* ============================================================================
   BYOK (Bring Your Own Key) — 내 AI 키 연결 — js/byok.js
   · AI JSA(jsa.html)와 HSE AI 어시스턴트(index.html)가 함께 쓰는 공용 모듈.
   · 키는 서버 DB가 아니라 이 브라우저(localStorage, hse.userApiKey)에만 보관한다.
   · 요청할 때만 userKey 로 실어 보내고, 화면 텍스트·콘솔에 키 값을 쓰지 않는다.
   · 공개 API
       HSEBYOK.mount(el, { variant: 'bar' | 'chip' | 'badge' })
       HSEBYOK.open() / close()
       HSEBYOK.payload()   → {} 또는 { userKey: { provider, apiKey }, fallbackToServer }
       HSEBYOK.state()     → { hasKey, provider, fallbackToServer }
       HSEBYOK.onChange(fn)
   ========================================================================== */
(function () {
  'use strict';

  var STORE_KEY = 'hse.userApiKey';
  var PROVIDERS = [
    {
      id: 'gemini', name: 'Google Gemini', short: 'Gemini', sub: '무료 키 발급 · 사진 분석',
      url: 'https://aistudio.google.com/apikey', ph: 'AIza…',
      free: '무료 — 카드 등록 없이 Google 계정만으로 발급',
      use: '사진·도면·법령 근거 분석 주력 (가장 추천)',
      steps: [
        'aistudio.google.com 접속 → Google 계정으로 로그인',
        '왼쪽 위 「Get API key」 → 「Create API key」 클릭',
        '「AIza…」로 시작하는 키를 복사( Ctrl/Cmd+C )'
      ],
      hint: 'gemini-3.5-flash 로 글·사진을 분석합니다. Google AI Studio에서 무료 키를 발급받을 수 있습니다.'
    },
    {
      id: 'openai', name: 'OpenAI', short: 'OpenAI', sub: 'GPT-4o · 4o-mini',
      url: 'https://platform.openai.com/api-keys', ph: 'sk-…',
      free: '유료 — 사용한 만큼 과금(크레딧 충전 필요, 무료 아님)',
      use: 'GPT-4o 사진 분석 — 결제 가능할 때만',
      steps: [
        'platform.openai.com/api-keys 접속 → 로그인',
        '「Create new secret key」 클릭 → 이름 입력',
        '「sk-…」 키를 복사 (한 번만 보이므로 바로 복사)'
      ],
      hint: 'gpt-4o-mini → gpt-4o 순서로 시도합니다. 사진 분석을 지원하며 사용량만큼 과금됩니다.'
    },
    {
      id: 'groq', name: 'Groq', short: 'Groq', sub: '빠른 무료 티어',
      url: 'https://console.groq.com/keys', ph: 'gsk_…',
      free: '무료 티어 — 한도가 넉넉하고 응답이 매우 빠름',
      use: '글 답변을 빠르게 받는 백업(초고속)',
      steps: [
        'console.groq.com 접속 → Google·GitHub 계정으로 로그인',
        '왼쪽 메뉴 「API Keys」 → 「Create API Key」 클릭',
        '「gsk_…」로 시작하는 키를 복사'
      ],
      hint: 'gpt-oss-120b(글)·qwen3.8-27b(사진)를 씁니다. 무료 티어 한도가 넉넉하고 응답이 빠릅니다.'
    },
    {
      id: 'openrouter', name: 'OpenRouter', short: 'OpenRouter', sub: '무료 모델 선택',
      url: 'https://openrouter.ai/settings/keys', ph: 'sk-or-…',
      free: '무료 :free 모델 사용(모델별 한도 있음)',
      use: '한도 초과 시 예비 백업(무료 모델)',
      steps: [
        'openrouter.ai/keys 접속 → 로그인',
        '「Create Key」 클릭 → 이름 입력 후 Create',
        '「sk-or-…」로 시작하는 키를 복사'
      ],
      hint: 'gemma-4-31b 등 :free 모델을 씁니다. 여러 공급자를 한 키로 쓰고 싶을 때 편합니다.'
    }
  ];

  function providerOf(id) {
    for (var i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].id === id) return PROVIDERS[i];
    return PROVIDERS[0];
  }

  /* ---------------------------------------------------------------- 저장소 */
  function read() {
    try {
      var raw = window.localStorage && window.localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return null;
      var id = String(s.provider || '');
      if (!providerOf(id) || providerOf(id).id !== id) return null;
      var key = String(s.apiKey || '');
      if (key.length < 8) return null;
      return { provider: id, apiKey: key, fallbackToServer: s.fallbackToServer === true };
    } catch (e) { return null; }
  }
  function write(s) {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify({
        provider: s.provider, apiKey: s.apiKey, fallbackToServer: s.fallbackToServer === true
      }));
      return true;
    } catch (e) { return false; }
  }
  function remove() {
    try { window.localStorage.removeItem(STORE_KEY); return true; } catch (e) { return false; }
  }

  function state() {
    var s = read();
    return s
      ? { hasKey: true, provider: s.provider, fallbackToServer: s.fallbackToServer }
      : { hasKey: false, provider: '', fallbackToServer: false };
  }

  function payload() {
    var s = read();
    if (!s) return {};
    return { userKey: { provider: s.provider, apiKey: s.apiKey }, fallbackToServer: !!s.fallbackToServer };
  }

  /* ------------------------------------------------------------- 상태 문구 */
  function labelText() {
    var s = read();
    if (!s) return '기본 무료 AI 사용 중';
    return '내 ' + providerOf(s.provider).short + ' 키 사용 중' + (s.fallbackToServer ? '' : ' · 자동 전환 꺼짐');
  }
  function badgeTone() { return read() ? 'user' : 'default'; }

  /* -------------------------------------------------------------- 마운트 */
  var mounts = [];
  var listeners = [];

  function btnBar() {
    return '<button type="button" data-byok-open class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px] transition active:scale-95 shrink-0">🔑 내 AI 키</button>';
  }

  function renderMount(m) {
    var el = m.el;
    if (!el) return;
    var s = read();
    if (m.variant === 'chip') {
      el.innerHTML = '<button type="button" data-byok-open title="내 AI 키 연결 — 사이트 기본 AI 대신 내 키로 처리"' +
        ' class="inline-flex items-center gap-1 h-8 px-2 rounded-lg font-bold text-[11.5px] transition active:scale-95 whitespace-nowrap"' +
        ' style="background:rgba(255,255,255,0.18);color:#ffffff;border:1px solid rgba(255,255,255,0.55);">' +
        '🔑<span class="hidden sm:inline">내 AI 키</span></button>';
      return;
    }
    if (m.variant === 'badge') {
      var st = s
        ? 'background:rgba(245,158,11,0.22);color:#FCD34D;border:1px solid rgba(245,158,11,0.5);'
        : 'background:rgba(255,255,255,0.14);color:#CBD5E1;border:1px solid rgba(255,255,255,0.22);';
      el.innerHTML = '<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold whitespace-nowrap" title="' + (s ? esc(providerOf(s.provider).name) + ' 키를 이 브라우저에서 사용 중' : '사이트 기본 무료 AI 사용 중') + '" style="' + st + '">' +
        (s ? '🔑 내 API 사용 중' : '기본 AI') + '</span>';
      return;
    }
    /* bar */
    var dot = s ? '#F59E0B' : '#CBD5E1';
    el.innerHTML = '<div class="flex flex-wrap items-center gap-2">' +
      '<span class="inline-flex items-center gap-1.5 text-[11.5px] text-slate-600">' +
      '<span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:' + dot + '"></span>' +
      'AI 분석 · <b class="' + (s ? 'text-amber-700' : 'text-slate-700') + '">' + esc(labelText()) + '</b>' +
      '</span>' + btnBar() +
      '<span class="text-[11px] text-slate-500 leading-snug">' +
      (s
        ? '내 키로 분석합니다. 실패·한도 초과 시 ' + (s.fallbackToServer ? '사이트 기본 AI로 자동 전환합니다.' : '자동 전환하지 않습니다(설정에서 변경).')
        : '키를 연결하면 사이트 무료 AI 대신 내 계정 한도로 분석하고, 사진은 선택한 공급자에게만 전송됩니다.') +
      '</span></div>';
  }

  function renderAll() {
    mounts.forEach(renderMount);
    listeners.forEach(function (fn) { try { fn(state()); } catch (e) { /* ignore */ } });
  }

  function mount(el, opts) {
    if (!el) return null;
    var m = { el: el, variant: (opts && opts.variant) || 'bar' };
    mounts = mounts.filter(function (x) { return x.el !== el; });
    mounts.push(m);
    renderMount(m);
    bindDelegates(el);
    return m;
  }

  function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

  /* 마운트된 요소 안의 클릭은 한 번만 위임으로 받는다 */
  function bindDelegates(el) {
    if (el.getAttribute('data-byok-bound') === '1') return;
    el.setAttribute('data-byok-bound', '1');
    el.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== el) {
        if (t.hasAttribute && t.hasAttribute('data-byok-open')) { ev.preventDefault(); open(); return; }
        t = t.parentNode;
      }
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------------------------------------------------------------- 토스트 */
  var toastTimer = null;
  function toast(msg, kind) {
    var el = document.getElementById('byokToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'byokToast';
      el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:28px;z-index:100;padding:10px 16px;border-radius:12px;color:#fff;font-size:12.5px;font-weight:700;box-shadow:0 10px 30px rgba(8,13,24,.3);font-family:inherit;max-width:90vw;text-align:center;transition:opacity .2s;';
      document.body.appendChild(el);
    }
    el.style.background = kind === 'err' ? '#E11D48' : kind === 'warn' ? '#B45309' : '#0F172A';
    el.textContent = msg;
    el.style.display = 'block';
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.opacity = '0'; setTimeout(function () { el.style.display = 'none'; }, 220); }, 2600);
  }

  /* ------------------------------------------------------------- 모달 UI */
  var STYLE = [
    '#byokOverlay{position:fixed;inset:0;z-index:95;display:none;overflow-y:auto;background:rgba(8,13,24,.62);padding:16px;font-family:"Noto Sans KR",system-ui,-apple-system,sans-serif;-webkit-overflow-scrolling:touch}',
    '#byokOverlay.on{display:block}',
    '.byok-modal{width:100%;max-width:540px;margin:20px auto;background:#fff;border-radius:18px;box-shadow:0 24px 60px rgba(8,13,24,.38);overflow:hidden;color:#0F172A}',
    '.byok-head{display:flex;align-items:flex-start;gap:10px;padding:14px 16px;background:#0F172A;color:#fff}',
    '.byok-head h3{margin:0;font-size:14.5px;font-weight:800;letter-spacing:-.01em;display:flex;align-items:center;gap:6px}',
    '.byok-head p{margin:3px 0 0;font-size:11px;color:#94A3B8;line-height:1.45}',
    '.byok-x{margin-left:auto;flex:none;width:30px;height:30px;border-radius:9px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.16);color:#fff;font-size:15px;line-height:1;cursor:pointer}',
    '.byok-body{padding:14px 16px 16px}',
    '.byok-note{border:1px solid #FDE68A;background:#FFFBEB;color:#7C2D12;border-radius:12px;padding:9px 11px;font-size:11.5px;line-height:1.55}',
    '.byok-lbl{display:block;margin:14px 0 6px;font-size:11.5px;font-weight:800;color:#334155}',
    '.byok-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}',
    '.byok-prov{text-align:left;border:1px solid #CBD5E1;background:#fff;border-radius:11px;padding:8px 10px;cursor:pointer;transition:border-color .12s,background .12s,box-shadow .12s}',
    '.byok-prov:hover{border-color:#F59E0B;background:#FFFBEB}',
    '.byok-prov.on{border-color:#F59E0B;background:#FFF7ED;box-shadow:0 0 0 2px rgba(245,158,11,.28)}',
    '.byok-prov b{display:block;font-size:12px;font-weight:800;color:#0F172A;line-height:1.3}',
    '.byok-prov span{display:block;font-size:10px;color:#64748B;margin-top:2px;line-height:1.3}',
    '.byok-prov.on span{color:#92400E}',
    '.byok-keyrow{display:flex;gap:6px;align-items:stretch}',
    '.byok-keyrow input{flex:1;min-width:0;border:1px solid #CBD5E1;border-radius:10px;padding:9px 11px;font-size:13px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.02em}',
    '.byok-keyrow input:focus{outline:none;border-color:#F59E0B;box-shadow:0 0 0 3px rgba(245,158,11,.16)}',
    '.byok-eye{flex:none;border:1px solid #CBD5E1;background:#F8FAFC;border-radius:10px;padding:0 11px;font-size:11.5px;font-weight:700;color:#475569;cursor:pointer}',
    '.byok-subline{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:#64748B}',
    '.byok-link{color:#B45309;font-weight:800;text-decoration:none;border-bottom:1px solid #FCD34D}',
    '.byok-link:hover{color:#92400E}',
    '.byok-hint{margin-top:6px;font-size:11px;color:#475569;line-height:1.5;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:7px 9px}',
    '.byok-chk{display:flex;gap:7px;align-items:flex-start;margin-top:13px;font-size:11.5px;color:#334155;line-height:1.5;cursor:pointer}',
    '.byok-chk input{margin-top:2px;width:15px;height:15px;accent-color:#D97706;flex:none}',
    '.byok-foot{display:flex;flex-wrap:wrap;gap:7px;margin-top:15px}',
    '.byok-btn{border:0;border-radius:11px;padding:10px 15px;font-size:12.5px;font-weight:800;cursor:pointer;transition:background .12s,opacity .12s}',
    '.byok-btn.save{background:linear-gradient(90deg,#F59E0B,#EA580C);color:#fff;box-shadow:0 6px 16px rgba(234,88,12,.24)}',
    '.byok-btn.save:hover{filter:brightness(1.05)}',
    '.byok-btn.del{background:#fff;border:1px solid #E11D48;color:#BE123C}',
    '.byok-btn.del:hover{background:#FFF1F2}',
    '.byok-btn.del[disabled]{opacity:.4;cursor:default;border-color:#CBD5E1;color:#94A3B8;background:#fff}',
    '.byok-msg{margin-top:9px;font-size:11.5px;line-height:1.5;border-radius:9px;padding:7px 9px;display:none}',
    '.byok-msg.err{display:block;background:#FFF1F2;border:1px solid #FECDD3;color:#BE123C}',
    '.byok-msg.ok{display:block;background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46}',
    '.byok-foot-note{margin-top:10px;font-size:10.5px;color:#94A3B8;line-height:1.5}',
    /* ── 발급·등록 설명서 (Step 11) ── */
    '.byok-guide{border:1px solid #BFDBFE;background:#F5F9FF;border-radius:12px;overflow:hidden}',
    '.byok-guide > summary{list-style:none;cursor:pointer;display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:10px 12px;font-size:12px;font-weight:800;color:#1E3A8A;background:#E8F1FF}',
    '.byok-guide > summary::-webkit-details-marker{display:none}',
    '.byok-guide > summary > b{color:#B45309}',
    '.byok-guide[open] > summary{border-bottom:1px solid #D3E4FB}',
    '.byok-guide-in{padding:11px 12px 12px}',
    '.byok-why{margin:0 0 10px;font-size:11.5px;line-height:1.6;color:#1E293B;background:#fff;border:1px solid #DBEAFE;border-radius:10px;padding:8px 10px}',
    '.byok-why b{color:#1D4ED8}',
    '.byok-steps{margin:0 0 12px;padding:0 0 0 2px;list-style:none;display:grid;gap:7px}',
    '.byok-steps li{position:relative;padding:7px 9px 7px 30px;background:#fff;border:1px solid #E2E8F0;border-radius:10px;font-size:11.5px;line-height:1.5;color:#0F172A}',
    '.byok-steps li > b{display:block;font-size:11.5px;font-weight:800;color:#B45309;margin-bottom:1px}',
    '.byok-steps li span b{display:inline;color:#1D4ED8;font-weight:800}',
    '.byok-steps li::before{content:counter(step);counter-increment:step;position:absolute;left:7px;top:8px;width:17px;height:17px;border-radius:50%;background:#2563EB;color:#fff;font-size:10.5px;font-weight:800;display:grid;place-items:center}',
    '.byok-steps{counter-reset:step}',
    '.byok-steps code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;background:#F1F5F9;border:1px solid #E2E8F0;border-radius:4px;padding:0 3px}',
    '.byok-guide-t{margin:0 0 7px;font-size:11px;font-weight:800;color:#334155;letter-spacing:-.01em}',
    '.byok-issues{display:grid;gap:6px;margin-bottom:9px}',
    '.byok-issue{border:1px solid #DBEAFE;border-radius:10px;background:#fff;overflow:hidden}',
    '.byok-issue.rec{border-color:#FCD34D;background:#FFFDF5}',
    '.byok-issue > summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:6px;padding:8px 10px;font-size:11.5px}',
    '.byok-issue > summary::-webkit-details-marker{display:none}',
    '.byok-issue .n{flex:none;width:16px;height:16px;border-radius:50%;background:#E2E8F0;color:#0F172A;font-size:10px;font-weight:800;display:grid;place-items:center}',
    '.byok-issue summary b{font-size:12px;font-weight:800;color:#0F172A}',
    '.byok-issue .tag{font-style:normal;font-size:9.5px;font-weight:800;color:#92400E;background:#FEF3C7;border:1px solid #FCD34D;border-radius:999px;padding:1px 6px}',
    '.byok-issue .s{margin-left:auto;font-size:10px;color:#64748B}',
    '.byok-issue .in{padding:0 10px 10px;font-size:11px;color:#334155;line-height:1.55}',
    '.byok-issue .in p{margin:6px 0 0}',
    '.byok-issue .in p b{color:#0F172A}',
    '.byok-issue .in ol{margin:6px 0 0;padding-left:16px;display:grid;gap:2px}',
    '.byok-issue .in ol li{font-size:11px;color:#0F172A}',
    '.byok-issue .acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:7px}',
    '.byok-pick{border:1px solid #CBD5E1;background:#F8FAFC;border-radius:8px;padding:4px 9px;font-size:10.5px;font-weight:800;color:#334155;cursor:pointer}',
    '.byok-pick:hover{border-color:#F59E0B;background:#FFFBEB;color:#92400E}',
    '.byok-guide-note{margin:0;font-size:10px;color:#64748B;line-height:1.5}',
    /* API 키 입력칸 — 브라우저 비밀번호 관리자(Chrome·Edge) 대응
       type="password" 를 쓰면 브라우저가 AI 질문 입력칸을 아이디로 오인해
       "비밀번호를 저장할까요?" 팝업을 띄운다. 그래서 type=text + -webkit-text-security 로 가린다. */
    '.byok-key-mask{-webkit-text-security:disc;text-security:disc}',
    '.byok-key-mask.is-shown{-webkit-text-security:none;text-security:none}'
  ].join('');

  var selected = 'gemini';

  /* API 키 칸을 가린다 — type=password 를 쓰지 않기 위한 처리(브라우저 비밀번호 저장 팝업 방지).
     -webkit-text-security 를 쓸 수 없는 브라우저에서만 type 으로 대신 가린다. */
  var MASK_CSS = (function () {
    try {
      var probe = document.createElement('input');
      probe.setAttribute('style', '-webkit-text-security:disc');
      probe.style.position = 'absolute';
      probe.style.left = '-9999px';
      (document.body || document.documentElement).appendChild(probe);
      var cs = window.getComputedStyle(probe);
      var v = (cs.webkitTextSecurity || cs.getPropertyValue('-webkit-text-security') || '').trim();
      probe.remove();
      return v === 'disc';
    } catch (e) { return false; }
  })();
  function setKeyMask(input, show) {
    if (!input) return;
    if (MASK_CSS) {
      input.classList.toggle('is-shown', !!show);
      if (input.type !== 'text') input.type = 'text';
    } else {
      input.type = show ? 'text' : 'password';
    }
  }
  function isKeyShown(input) {
    if (!input) return false;
    return MASK_CSS ? input.classList.contains('is-shown') : input.type === 'text';
  }

  function ensureModal() {
    if (document.getElementById('byokOverlay')) return;
    var st = document.createElement('style');
    st.id = 'byokStyle';
    st.textContent = STYLE;
    document.head.appendChild(st);

    var wrap = document.createElement('div');
    wrap.id = 'byokOverlay';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML =
      '<div class="byok-modal" role="dialog" aria-modal="true" aria-labelledby="byokTitle">' +
        '<div class="byok-head">' +
          '<div style="min-width:0">' +
            '<h3 id="byokTitle">🔑 내 AI 키 연결</h3>' +
            '<p>내 키를 쓰면 사이트 기본 무료 AI 대신 내 계정 한도로 처리합니다. AI JSA와 HSE AI 어시스턴트에 함께 적용됩니다.</p>' +
          '</div>' +
          '<button type="button" class="byok-x" data-byok-close aria-label="닫기">×</button>' +
        '</div>' +
        '<div class="byok-body">' +
          '<details class="byok-guide" id="byokGuide" open>' +
            '<summary><span aria-hidden="true">📖</span> 처음이세요? 개인 무료 API 키 발급·등록 설명서 <b>(3단계)</b></summary>' +
            '<div class="byok-guide-in">' +
              '<p class="byok-why"><b>왜 등록하나요?</b> 사이트 기본 AI는 공용 무료 한도를 여러 사람이 함께 쓰기 때문에, 사람이 몰리면 느려지거나 잠시 제한될 수 있습니다. 내 무료 키를 넣으면 <b>내 한도·내 속도</b>로 답하고, 키는 <b>이 브라우저에만</b> 저장됩니다(서버 DB 저장 없음).</p>' +
              '<ol class="byok-steps">' +
                '<li><b>1단계 · 무료 키 발급</b><span>아래 「발급처별 안내」에서 하나를 고르고 순서대로 클릭합니다. Google 계정이 있다면 <b>Google Gemini</b>가 가장 쉽습니다.</span></li>' +
                '<li><b>2단계 · 키 복사</b><span><code>AIza…</code> <code>gsk_…</code> <code>sk-or-…</code> 처럼 생긴 문자열 <b>전체</b>를 복사합니다(빈칸·줄바꿈 없이).</span></li>' +
                '<li><b>3단계 · 붙여넣고 저장</b><span>아래 「공급자 선택」에서 같은 서비스를 고르고 「API 키」칸에 붙여넣은 뒤 <b>저장</b>. 저장되면 상단 배지가 <b>내 API 사용 중</b>으로 바뀍니다.</span></li>' +
              '</ol>' +
              '<p class="byok-guide-t">발급처별 안내 — 등록 가능한 4종</p>' +
              '<div class="byok-issues" id="byokIssues"></div>' +
              '<p class="byok-guide-note">발급처 페이지·무료 한도는 각 서비스 정책에 따라 바뀔 수 있습니다. 이미 다른 곳에서 쓰는 키가 있다면 발급받지 않고 그 키를 그대로 넣어도 됩니다.</p>' +
            '</div>' +
          '</details>' +
          '<div class="byok-note">API 키는 서버 DB에 저장되지 않고, 현재 사용 중인 브라우저(localStorage)에만 보관됩니다. 요청 시 HTTPS로 일회성 전달되며 서버 로그에 남기지 않습니다.</div>' +
          '<label class="byok-lbl">공급자 선택</label>' +
          '<div class="byok-grid" id="byokProvGrid"></div>' +
          '<label class="byok-lbl" for="byokKeyInput">API 키</label>' +
          '<div class="byok-keyrow">' +
            '<input id="byokKeyInput" type="text" name="hse-byok-api-key" class="byok-key-mask" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" inputmode="text" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-protonpass-ignore="true" data-form-type="other" aria-autocomplete="none" placeholder="" aria-describedby="byokKeyHint">' +
            '<button type="button" class="byok-eye" id="byokEye" aria-label="키 보기 전환">보기</button>' +
          '</div>' +
          '<div class="byok-subline" id="byokSubline"></div>' +
          '<div class="byok-hint" id="byokKeyHint"></div>' +
          '<label class="byok-chk"><input type="checkbox" id="byokFallback">' +
            '<span>내 키 실패/한도 초과 시 <b>사이트 기본 AI로 자동 전환</b> <span style="color:#B45309">(기본: 꺼짐)</span><br><span style="color:#64748B;font-size:10.5px">끄면 내 키가 실패할 때 사이트 무료 키로 넘어가지 않고, 키 오류를 그대로 알려 줍니다.</span></span>' +
          '</label>' +
          '<div class="byok-foot">' +
            '<button type="button" class="byok-btn save" id="byokSave">저장</button>' +
            '<button type="button" class="byok-btn del" id="byokDelete">키 삭제(기본 AI로 복귀)</button>' +
          '</div>' +
          '<div class="byok-msg" id="byokMsg"></div>' +
          '<p class="byok-foot-note">키는 이 브라우저에만 남습니다. 브라우저 방문 기록·사이트 데이터를 지우면 함께 삭제됩니다. 공용 PC에서는 쓰지 마세요.</p>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap);
    bindModal();
    paintIssues();
  }

  function paintIssues() {
    var box = document.getElementById('byokIssues');
    if (!box) return;
    box.innerHTML = PROVIDERS.map(function (p, i) {
      var rec = p.id === 'gemini';
      return '<details class="byok-issue' + (rec ? ' rec' : '') + '">' +
        '<summary><span class="n">' + (i + 1) + '</span><b>' + esc(p.name) + '</b>' +
        (rec ? '<i class="tag">가장 추천</i>' : '') +
        '<span class="s">' + esc(p.sub) + '</span></summary>' +
        '<div class="in">' +
          '<p><b>무료 여부</b> ' + esc(p.free) + '</p>' +
          '<p><b>추천 용도</b> ' + esc(p.use) + '</p>' +
          '<ol>' + p.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
          '<div class="acts"><a class="byok-link" href="' + p.url + '" target="_blank" rel="noopener noreferrer">' + esc(p.name) + ' 키 발급 페이지 열기 ↗</a>' +
          '<button type="button" class="byok-pick" data-byok-prov="' + p.id + '">이 서비스 선택</button></div>' +
        '</div></details>';
    }).join('');
  }

  function paintProvider() {
    var grid = document.getElementById('byokProvGrid');
    if (!grid) return;
    grid.innerHTML = PROVIDERS.map(function (p) {
      return '<button type="button" class="byok-prov' + (p.id === selected ? ' on' : '') + '" data-byok-prov="' + p.id + '" aria-pressed="' + (p.id === selected ? 'true' : 'false') + '">' +
        '<b>' + esc(p.name) + '</b><span>' + esc(p.sub) + '</span></button>';
    }).join('');
    var p = providerOf(selected);
    var input = document.getElementById('byokKeyInput');
    if (input) {
      input.placeholder = p.ph;
      /* 저장된 키가 이미 있으면 입력칸은 비워 두고 안내만 한다(키 값을 DOM에 다시 쓰지 않는다) */
      var s = read();
      input.placeholder = s ? '새 키를 넣으면 교체됩니다' : p.ph;
    }
    var hint = document.getElementById('byokKeyHint');
    if (hint) hint.textContent = p.hint;
    var sub = document.getElementById('byokSubline');
    if (sub) {
      var saved = read();
      sub.innerHTML = '<a class="byok-link" href="' + p.url + '" target="_blank" rel="noopener noreferrer">' + esc(p.name) + ' 키 발급 페이지 열기 ↗</a>' +
        (saved && saved.provider === selected
          ? '<span>· 이 브라우저에 저장된 ' + esc(p.short) + ' 키가 있습니다</span>'
          : '');
    }
    /* 방금 저장해도 삭제 버튼이 바로 쓸 수 있게 상태를 맞춘다 */
    var del = document.getElementById('byokDelete');
    if (del) del.disabled = !read();
  }

  function msg(text, kind) {
    var el = document.getElementById('byokMsg');
    if (!el) return;
    if (!text) { el.className = 'byok-msg'; el.textContent = ''; return; }
    el.className = 'byok-msg ' + (kind || 'err');
    el.textContent = text;
  }

  function bindModal() {
    var wrap = document.getElementById('byokOverlay');
    wrap.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t === wrap) { close(); return; }
      while (t && t !== wrap) {
        if (t.hasAttribute && t.hasAttribute('data-byok-close')) { close(); return; }
        if (t.hasAttribute && t.hasAttribute('data-byok-prov')) {
          selected = t.getAttribute('data-byok-prov');
          paintProvider();
          msg('');
          return;
        }
        t = t.parentNode;
      }
    });
    document.getElementById('byokEye').addEventListener('click', function () {
      var i = document.getElementById('byokKeyInput');
      if (!i) return;
      var show = !isKeyShown(i);
      setKeyMask(i, show);
      this.textContent = show ? '가리기' : '보기';
      this.setAttribute('aria-label', show ? '키 가리기' : '키 보기');
    });
    document.getElementById('byokSave').addEventListener('click', function () {
      var input = document.getElementById('byokKeyInput');
      var raw = String((input && input.value) || '').trim();
      if (!raw) { msg('API 키를 입력해 주세요. 발급 페이지에서 복사해 붙여 넣으면 됩니다.'); if (input) input.focus(); return; }
      if (raw.length < 8) { msg('API 키가 너무 짧습니다. 발급 페이지에서 전체 키를 복사해 주세요.'); return; }
      if (/\s/.test(raw)) { msg('키에 공백이 들어갔습니다. 복사한 키를 그대로 붙여 넣어 주세요.'); return; }
      var ok = write({ provider: selected, apiKey: raw, fallbackToServer: document.getElementById('byokFallback').checked });
      if (!ok) { msg('브라우저 저장소를 쓸 수 없습니다(시크릿 모드 등). 일반 창에서 다시 시도해 주세요.'); return; }
      if (input) input.value = '';
      paintProvider();
      renderAll();
      var p = providerOf(selected);
      msg('저장했습니다. 이 브라우저에서 AI JSA·HSE AI 어시스턴트 모두 🔑 내 ' + p.short + ' 키로 처리합니다.', 'ok');
      toast('🔑 내 ' + p.short + ' 키를 연결했습니다.', 'ok');
      setTimeout(function () { close(); }, 900);
    });
    document.getElementById('byokDelete').addEventListener('click', function () {
      var s = read();
      if (!s) { msg('저장된 키가 없습니다.', 'ok'); return; }
      var ask = window.confirm('저장된 API 키를 이 브라우저에서 삭제하고 사이트 기본 AI로 돌아갈까요?');
      if (!ask) return;
      remove();
      paintProvider();
      renderAll();
      msg('키를 삭제했습니다. 이제 사이트 기본 AI로 동작합니다.', 'ok');
      toast('키를 삭제했습니다. 기본 AI로 복귀합니다.', 'ok');
      setTimeout(function () { close(); }, 800);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && wrap.classList.contains('on')) close();
    });
  }

  function open() {
    ensureModal();
    var s = read();
    selected = s ? s.provider : 'gemini';
    document.getElementById('byokFallback').checked = s ? s.fallbackToServer === true : false;
    var input = document.getElementById('byokKeyInput');
    if (input) { input.value = ''; setKeyMask(input, false); }
    var eye = document.getElementById('byokEye');
    if (eye) { eye.textContent = '보기'; eye.setAttribute('aria-label', '키 보기 전환'); }
    var del = document.getElementById('byokDelete');
    if (del) del.disabled = !s;
    msg('');
    paintProvider();
    /* 처음 쓰는 사람에게는 설명서를 펼쳐 둔다(이미 키가 있으면 접어 둔다) */
    var gd = document.getElementById('byokGuide');
    if (gd) gd.open = !s;
    var wrap = document.getElementById('byokOverlay');
    wrap.classList.add('on');
    wrap.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    setTimeout(function () { if (input && window.innerWidth > 640) input.focus(); }, 120);
  }

  /* AI 패널의 「무료 API 키 등록 · 방법 보기」 → 설명서를 펼친 상태로 열기 */
  function openGuide() {
    ensureModal();
    open();
    var gd = document.getElementById('byokGuide');
    if (gd) {
      gd.open = true;
      /* 넓은 화면은 설명서 위치로, 폰은 머리말(제목·닫기)이 보이게 맨 위로 */
      setTimeout(function () {
        try {
          if (window.innerWidth > 640) gd.scrollIntoView({ behavior: 'smooth', block: 'start' });
          else document.getElementById('byokOverlay').scrollTop = 0;
        } catch (e) {}
      }, 160);
    }
  }

  function close() {
    var wrap = document.getElementById('byokOverlay');
    if (!wrap) return;
    var input = document.getElementById('byokKeyInput');
    if (input) { input.value = ''; setKeyMask(input, false); if (input.blur) { try { input.blur(); } catch (e) {} } }   /* 닫을 때 키를 화면에 남기지 않는다 */
    wrap.classList.remove('on');
    wrap.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  /* 초기 마운트(페이지에 id 로 자리가 있으면 자동 연결) */
  function autoMount() {
    var bar = document.getElementById('hseByokBar');
    if (bar) mount(bar, { variant: 'bar' });
    var chip = document.getElementById('hseByokChip');
    if (chip) mount(chip, { variant: 'chip' });
    var badge = document.getElementById('hseByokBadge');
    if (badge) mount(badge, { variant: 'badge' });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoMount);
  } else {
    autoMount();
  }

  window.HSEBYOK = {
    mount: mount,
    open: open,
    openGuide: openGuide,
    close: close,
    payload: payload,
    state: state,
    onChange: onChange,
    providers: PROVIDERS,
    toast: toast
  };
})();
