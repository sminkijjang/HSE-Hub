#!/usr/bin/env python3
"""개인 모드(내 작업실) 로컬 실측 — 390×844 · 1440×900.
   · 브라우저 저장소에 실제 기록 모양의 샘플을 심고, HB 등급을 정회원으로 대체해 화면을 검증한다.
   · 실제 로그인·실데이터는 쓰지 않는다(auth.js testSession 은 localhost 전용).
"""
import asyncio, json, sys
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8791/index.html"

SEED = """
(() => {
  const now = Date.now();
  const iso = (d) => new Date(now - d * 3600 * 1000).toISOString();
  // 내 JSA (게스트 저장 · 로그인 캐시 모양)
  const docs = [
    { id: 'loc-test1', origin: 'local', meta: { docNo: 'HSE-JSA-2026-001', rev: '0', taskName: '화학설비 배관 교체', taskSummary: '설비 정지 후 배관 교체' },
      flow: [], items: [], media: [], detailLevel: 'simple', status: 'reviewed', createdAt: iso(50), updatedAt: iso(3) },
    { id: 'loc-test2', origin: 'local', meta: { docNo: 'HSE-JSA-2026-002', rev: '1', taskName: '고소작업 발판 설치', taskSummary: '' },
      flow: [], items: [], media: [], detailLevel: 'simple', status: 'draft', createdAt: iso(90), updatedAt: iso(30) }
  ];
  localStorage.setItem('hse.jsa.docs.v1', JSON.stringify(docs));
  // 교육 진도 (hire8 2교시, hyperbaric 3교시)
  const edu = { v: 2, certs: [{ no: 'HSE-EDU-20261201-REG8-ABC123', courseId: 'hire8', name: '송민기', hours: 8, doneHours: '8교시 · 8시간', issued: '2026.12.01', note: '', at: iso(300) }],
    courses: { hire8: { modules: { 1: { done: true }, 2: { done: true } } }, hyperbaric: { modules: { 1: { done: true }, 2: { done: true }, 3: { done: true } } } } };
  localStorage.setItem('hsehub.edu.v2', JSON.stringify(edu));
  // 위험성평가 진도
  localStorage.setItem('hsehub.risk.v1', JSON.stringify({ v: 1, modules: { 'A-02': { done: true, last: 1, watched: {} }, 'A-03': { done: false, last: 2, watched: {} } }, settings: { voice: 'hyunsu', rate: 1, autoNext: true } }));
  // 저장함 · 최근 화학물질
  localStorage.setItem('hsehub.ws.saved.v1', JSON.stringify([
    { type: 'portal', id: 'b-test-1', title: '(검증) 산업안전보건법 시행규칙 개정 브리핑', sub: '브리핑·사고 상세', ts: now - 86400000 },
    { type: 'law', id: 'q:지게차', title: '법령 검색 — 지게차', sub: '법규·조문 통합 검토 보고서', query: '지게차', ts: now - 3 * 86400000 }
  ]));
  localStorage.setItem('hsehub.ws.chem.v1', JSON.stringify([{ name: '아세톤', idx: '0', ts: now - 7200000 }]));
  localStorage.setItem('hsehub.recentWorks.v1', JSON.stringify([{ kind: 'AI JSA', title: 'AI JSA', href: 'jsa.html', ts: now - 3600000 }]));
})();
"""

FAKE_HB = """
(() => {
  const s = { user: { id: 'test-user', email: 'tester@example.com', user_metadata: { name: '테스트' } } };
  if (window.HB) {
    HB.session = () => s; HB.sessionReady = () => true;
    HB.role = () => 'member'; HB.roleReady = () => true; HB.roleText = () => '정회원';
  }
  if (window.HSEAuth && HSEAuth.testSession) HSEAuth.testSession(s, 'member');
  return !!(window.HU && HU.wsAllowed && HU.wsAllowed());
})();
"""

METRICS = """
(() => {
  const de = document.documentElement;
  const overflow = Math.max(0, de.scrollWidth - de.clientWidth);
  const wsbar = document.getElementById('uhWsBar');
  const cs = wsbar ? getComputedStyle(wsbar) : null;
  const rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (sel) => { const e = document.querySelector(sel); if (!e) return 'missing'; const s = getComputedStyle(e); return (s.display !== 'none' && s.visibility !== 'hidden' && e.getBoundingClientRect().height > 0) ? 'visible' : 'hidden'; };
  return {
    overflowX: overflow,
    wsbarDisplay: cs ? cs.display : 'none',
    portal: {
      nav: vis('.uh-nav'), axisbar: vis('.uh-axisbar'), searchBtn: vis('.uh-icon-btn[data-uh-search]'),
      viewToggle: vis('.uh-view'), menuBtn: vis('.uh-menu-btn'), brand: vis('.uh-brand'), hero: vis('.mx-hero-wrap')
    },
    tabs: Array.from(document.querySelectorAll('.uh-ws-tabs button')).map(b => ({ t: b.textContent.trim(), sel: b.getAttribute('aria-selected'), w: Math.round(b.getBoundingClientRect().width) })),
    tabScroll: (() => { const t = document.querySelector('.uh-ws-tabs'); return t ? { scroll: t.scrollWidth, client: t.clientWidth } : null; })(),
    panel: { home: vis('#wsPanelHome'), jsa: vis('#wsPanelJsa'), edu: vis('#wsPanelEdu'), saved: vis('#wsPanelSaved'), posts: vis('#wsPanelPosts') },
    wsbarRect: rect('#uhWsBar'),
    rows: {
      continue: document.querySelectorAll('#wsContinueList .ws-cont-card').length,
      jsa: document.querySelectorAll('#wsJsaList .ws-row').length,
      edu: document.querySelectorAll('#wsEduList .ws-row').length,
      saved: document.querySelectorAll('#wsSavedList .ws-row').length,
      chem: document.querySelectorAll('#wsChemList .ws-row').length,
      posts: document.querySelectorAll('#wsPostList .ws-row').length
    },
    text: {
      continue: (document.getElementById('wsContinueList') || {}).innerText || '',
      jsa: (document.getElementById('wsJsaList') || {}).innerText || '',
      edu: (document.getElementById('wsEduList') || {}).innerText || ''
    }
  };
})();
"""

async def run(width, height, tag):
    errors = []
    out = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=2)
        page.on("console", lambda m: errors.append({"type": m.type, "text": m.text}) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append({"type": "pageerror", "text": str(e)}))
        await page.goto(BASE, wait_until="domcontentloaded")
        await page.evaluate(SEED)
        await page.reload(wait_until="domcontentloaded")
        await page.wait_for_timeout(1200)
        ok = await page.evaluate(FAKE_HB)
        out["allowed"] = ok
        await page.evaluate("HU.setPortalView('workspace')")
        await page.wait_for_timeout(900)
        out["home"] = await page.evaluate(METRICS)
        await page.screenshot(path=f"deliverables/pr-workspace-mode/_raw/{tag}-home.png", full_page=True)

        # 탭 전환 (내 JSA)
        await page.click('[data-ws-tab="jsa"]')
        await page.wait_for_timeout(700)
        out["jsa"] = await page.evaluate(METRICS)
        await page.screenshot(path=f"deliverables/pr-workspace-mode/_raw/{tag}-jsa.png", full_page=True)

        for t in ["edu", "saved", "posts", "home"]:
            await page.click(f'[data-ws-tab="{t}"]')
            await page.wait_for_timeout(600)
            out[t] = await page.evaluate(METRICS)

        # ← 포털로
        await page.click('#uhWsPortal')
        await page.wait_for_timeout(600)
        bp = await page.evaluate(METRICS)
        bp["hash"] = await page.evaluate("location.hash")
        bp["view"] = await page.evaluate("document.body.getAttribute('data-portal-view')")
        out["backToPortal"] = bp
        await browser.close()
    out["consoleErrors"] = errors
    return out

async def main():
    import os
    os.makedirs("deliverables/pr-workspace-mode/_raw", exist_ok=True)
    res = {}
    res["mobile390"] = await run(390, 844, "ws-mobile-390")
    res["desktop1440"] = await run(1440, 900, "ws-desktop-1440")
    def brief(o):
        h = o.get("home", {})
        jsa = o.get("jsa", {})
        b = o.get("backToPortal", {})
        edu_text = (o.get("edu", {}).get("text") or {}).get("edu", "")
        return {
            "allowed": o.get("allowed"),
            "overflowX_home": h.get("overflowX"),
            "wsbar": h.get("wsbarRect"),
            "portal_home": h.get("portal"),
            "tabs_home": [t["t"] + ":" + str(t["w"]) + ":" + str(t["sel"]) for t in (h.get("tabs") or [])],
            "tabScroll_home": h.get("tabScroll"),
            "panel_home": h.get("panel"),
            "rows_home": h.get("rows"),
            "rows_jsa": jsa.get("rows"),
            "panel_jsa": jsa.get("panel"),
            "edu_first": edu_text.split("이어 듣기")[0][:160] if edu_text else "",
            "back_view": b.get("view"),
            "back_overflowX": b.get("overflowX"),
            "consoleErrors": o.get("consoleErrors"),
        }

    out = {k: brief(v) for k, v in res.items()}
    with open("deliverables/pr-workspace-mode/_raw/metrics.json", "w") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    print(json.dumps(out, ensure_ascii=False, indent=1))

asyncio.run(main())
