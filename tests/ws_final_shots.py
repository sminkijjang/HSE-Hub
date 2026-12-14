#!/usr/bin/env python3
"""대표 스크린샷 3장 + ★ 저장 흐름 실측 (390×844 · 1440×900)."""
import asyncio, json, os
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8791/index.html"
OUT = "deliverables/pr-workspace-mode"
RAW = OUT + "/_raw"
os.makedirs(RAW, exist_ok=True)

SEED = open("tests/ws_seed.js").read()

FAKE_HB = """
(() => {
  const s = { user: { id: 'test-user', email: 'tester@example.com', user_metadata: { name: '테스트' } } };
  if (window.HB) { HB.session = () => s; HB.sessionReady = () => true; HB.role = () => 'member'; HB.roleReady = () => true; }
  if (window.HSEAuth && HSEAuth.testSession) HSEAuth.testSession(s, 'member');
  return !!(window.HU && HU.wsAllowed && HU.wsAllowed());
})();
"""

async def main():
    res = {}
    async with async_playwright() as p:
        b = await p.chromium.launch()

        # ---------- 모바일 390 ----------
        pg = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(BASE, wait_until="domcontentloaded")
        await pg.evaluate(SEED)
        await pg.reload(wait_until="domcontentloaded")
        await pg.wait_for_timeout(1200)
        res["allowed"] = await pg.evaluate(FAKE_HB)
        await pg.evaluate("HU.setPortalView('workspace')")
        await pg.wait_for_timeout(900)
        await pg.screenshot(path=f"{OUT}/ws-mobile-390.png")
        res["mobile_home"] = await pg.evaluate("""(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          title: (document.getElementById('mxWsTitle')||{}).textContent,
          cont: document.querySelectorAll('#wsContinueList .ws-cont-card').length,
          h: Math.round(document.querySelector('.uh-header').getBoundingClientRect().height)
        }))()""")
        await pg.click('[data-ws-tab="saved"]')
        await pg.wait_for_timeout(600)
        await pg.screenshot(path=f"{OUT}/ws-mobile-tabs-390.png")
        res["mobile_saved"] = await pg.evaluate("""(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          title: (document.getElementById('mxWsTitle')||{}).textContent,
          savedRows: document.querySelectorAll('#wsSavedList .ws-row').length,
          chemRows: document.querySelectorAll('#wsChemList .ws-row').length,
          panelVisible: !document.getElementById('wsPanelSaved').hidden
        }))()""")

        # ★ 저장 흐름 — 브리핑 상세를 열고 ★ 를 눌러 저장함에 담긴다
        await pg.evaluate("HU.setPortalView('portal', true)")
        await pg.wait_for_timeout(500)
        open_star = await pg.evaluate("""(() => {
          const id = (window.DATA_WS || null);
          return true;
        })()""")
        detail = await pg.evaluate("""(() => {
          const card = document.querySelector('[onclick*="HU.openDetail"]');
          const m = card ? (card.getAttribute('onclick')||'').match(/openDetail\\('([^']+)'\\)/) : null;
          if (!m) return { ok:false };
          HU.openDetail(m[1]);
          return { ok:true, id:m[1], title:(document.getElementById('detailTitle')||{}).textContent };
        })()""")
        await pg.wait_for_timeout(400)
        if detail.get("ok"):
            await pg.click('#detailStar')
            await pg.wait_for_timeout(300)
            detail["savedAfterClick"] = await pg.evaluate("(() => { const a=JSON.parse(localStorage.getItem('hsehub.ws.saved.v1')||'[]'); return a.length; })()")
            detail["starPressed"] = await pg.evaluate("document.getElementById('detailStar').getAttribute('aria-pressed')")
            await pg.screenshot(path=f"{RAW}/star-detail-390.png")
        res["star"] = detail
        res["errs_mobile"] = errs
        await pg.close()

        # ---------- PC 1440 ----------
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        await pg.goto(BASE, wait_until="domcontentloaded")
        await pg.evaluate(SEED)
        await pg.reload(wait_until="domcontentloaded")
        await pg.wait_for_timeout(1200)
        await pg.evaluate(FAKE_HB)
        await pg.evaluate("HU.setPortalView('workspace')")
        await pg.wait_for_timeout(900)
        await pg.screenshot(path=f"{OUT}/ws-desktop-1440.png")
        res["desktop"] = await pg.evaluate("""(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          title: (document.getElementById('mxWsTitle')||{}).textContent,
          headerH: Math.round(document.querySelector('.uh-header').getBoundingClientRect().height),
          portalNav: getComputedStyle(document.querySelector('.uh-nav')).display
        }))()""")
        await pg.close()
        await b.close()

    with open(f"{RAW}/final-metrics.json", "w") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    print(json.dumps(res, ensure_ascii=False, indent=1))

asyncio.run(main())
