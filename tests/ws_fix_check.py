#!/usr/bin/env python3
"""2026-12-14 PR 검증 — ①메뉴 축 이동 ②드로어에서 플로팅 뒤로 숨김 ③하위 페이지 브랜드명
   + 개인 모드 게이트(샘플 미리보기) / 하위 페이지 '← 내 작업실' 복귀 줄 / 320px 가로 넘침.
"""
import asyncio, json, os
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8791/index.html"
OUT = "deliverables/pr-workspace-mode/_raw"
os.makedirs(OUT, exist_ok=True)

PROBE_AXIS = """
(() => {
  const grab = (sel) => Array.from(document.querySelectorAll(sel)).map(a => (a.querySelector('b') ? a.querySelector('b').textContent.trim() : a.textContent.trim()));
  const lawPanel = document.querySelector('[data-uh-panel="law"]');
  const fieldPanel = document.querySelector('[data-uh-panel="field"]');
  const lawSheet = document.querySelector('[data-uh-sheet="law"]');
  const fieldSheet = document.querySelector('[data-uh-sheet="field"]');
  const drawer = document.getElementById('uhDrawer');
  const drawerGroups = drawer ? Array.from(drawer.querySelectorAll('.uh-dgroup-t')).map((t, i, all) => {
    const list = t.nextElementSibling;
    return { group: t.textContent.trim(), items: list ? Array.from(list.querySelectorAll('a')).map(a => a.textContent.trim()) : [] };
  }) : [];
  return {
    pcLaw: lawPanel ? grab('[data-uh-panel="law"] a') : [],
    pcField: fieldPanel ? grab('[data-uh-panel="field"] a') : [],
    sheetLaw: lawSheet ? grab('[data-uh-sheet="law"] a') : [],
    sheetField: fieldSheet ? grab('[data-uh-sheet="field"] a') : [],
    drawer: drawerGroups
  };
})();
"""

BRAND = "(() => document.getElementById('siteTitle') ? document.getElementById('siteTitle').textContent.trim() : 'missing')()"

async def main():
    res = {}
    async with async_playwright() as p:
        b = await p.chromium.launch()

        # ---------- PC 1440 ----------
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(BASE, wait_until="domcontentloaded")
        await pg.wait_for_timeout(1200)
        res["axis1440"] = await pg.evaluate(PROBE_AXIS)
        # PC 드롭다운 열어 스크린샷
        await pg.click('button[data-uh-axis="law"]')
        await pg.wait_for_timeout(400)
        await pg.screenshot(path=f"{OUT}/fix-menu-law-1440.png")
        await pg.click('button[data-uh-axis="field"]')
        await pg.wait_for_timeout(400)
        await pg.screenshot(path=f"{OUT}/fix-menu-field-1440.png")
        await pg.keyboard.press("Escape")
        res["brandIndex"] = await pg.evaluate(BRAND)
        res["errs1440"] = errs
        await pg.close()

        # ---------- 모바일 390 ----------
        pg = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        await pg.goto(BASE, wait_until="domcontentloaded")
        await pg.wait_for_timeout(1400)
        # 드로어(≡) 열고 하단까지 스크롤 → 플로팅 뒤로 보임 여부
        await pg.click('[data-hb-menu-btn]')
        await pg.wait_for_timeout(500)
        drawer_open = await pg.evaluate("!document.getElementById('uhDrawer').hidden")
        back_hidden = await pg.evaluate("(() => { const el=document.getElementById('hbBackBar'); return el ? el.hidden : 'missing'; })()")
        body_cls = await pg.evaluate("document.body.classList.contains('hb-menu-open')")
        await pg.screenshot(path=f"{OUT}/fix-drawer-floatback-390.png")
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(400)
        back_after = await pg.evaluate("(() => { const el=document.getElementById('hbBackBar'); return el ? el.hidden : 'missing'; })()")
        res["drawer"] = {"open": drawer_open, "bodyMenuOpen": body_cls, "floatBackHiddenWhileOpen": back_hidden, "floatBackAfterClose": back_after}

        # 게이트 + 샘플 미리보기 (비로그인)
        await pg.evaluate("HU.setPortalView('workspace')")
        await pg.wait_for_timeout(600)
        res["gate"] = await pg.evaluate("""(() => {
          const g=document.getElementById('workspaceGate'), w=document.getElementById('workspaceView');
          return { gateHidden: g.hidden, dashHidden: w.hidden, gateText: g.innerText.slice(0,120) };
        })()""")
        await pg.click('#wsSampleBtn')
        await pg.wait_for_timeout(400)
        res["sample"] = await pg.evaluate("""(() => {
          const s=document.getElementById('wsSamplePreview');
          return { shown: !s.hidden, rows: s.querySelectorAll('.ws-sample-row').length, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
        })()""")
        await pg.screenshot(path=f"{OUT}/fix-gate-sample-390.png", full_page=True)

        # 하위 페이지 브랜드 · 복귀 줄
        for page, tag in [("jsa.html", "jsa"), ("edu.html", "edu"), ("risk.html", "risk")]:
            await pg.goto(f"http://127.0.0.1:8791/{page}?from=workspace", wait_until="domcontentloaded")
            await pg.wait_for_timeout(1500)
            res["brand_" + tag] = await pg.evaluate(BRAND)
            res["entry_" + tag] = await pg.evaluate("""(() => {
              const e=document.getElementById('uhWsEntry');
              if(!e) return 'missing';
              const a=e.querySelector('a');
              return { text: e.innerText.replace(/\\n/g,' ').slice(0,40), href: a ? a.getAttribute('href') : '', overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
            })()""")
            await pg.screenshot(path=f"{OUT}/fix-subpage-{tag}-390.png")
        await pg.close()

        # ---------- 320px 넘침 ----------
        pg = await b.new_page(viewport={"width": 320, "height": 700})
        await pg.goto(BASE, wait_until="domcontentloaded")
        await pg.wait_for_timeout(1200)
        await pg.evaluate("""(() => {
          const s={user:{id:'t',email:'t@t',user_metadata:{name:'테스트'}}};
          if(window.HB){HB.session=()=>s;HB.sessionReady=()=>true;HB.role=()=>'member';HB.roleReady=()=>true;}
          if(window.HSEAuth&&HSEAuth.testSession)HSEAuth.testSession(s,'member');
        })()""")
        await pg.evaluate("HU.setPortalView('workspace')")
        await pg.wait_for_timeout(700)
        res["w320"] = await pg.evaluate("""(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          tabsScroll: (() => { const t=document.querySelector('.uh-ws-tabs'); return t ? {s:t.scrollWidth,c:t.clientWidth}:null; })()
        }))()""")
        await pg.screenshot(path=f"{OUT}/ws-320-home.png", full_page=True)
        await b.close()

    with open(f"{OUT}/fix-metrics.json", "w") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    print(json.dumps(res, ensure_ascii=False, indent=1)[:7000])

asyncio.run(main())
