#!/usr/bin/env python3
"""PR #9 rebase QA — 순차 등장(음성 재생 중 PPT식 공개) 실측.

EDU.toggleTts() 로 음성을 켠 뒤 슬라이드를 이동하면 setupReveal 이 .rv 단위를 만들고
자막 진행에 맞춰 .in 을 붙인다. 100ms / 1.5s / 5s 세 시점의 등장 수를 기록한다.
"""
import json, os, sys, threading, time
sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve
ROOT='/workspace/tmp/hse-hub-onboarding-pilot'
OUT=os.path.join(ROOT,'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/player')
PORT=8875
CHROME='/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH']='/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
SEED={"v":2,"courses":{"hire8":{"modules":{str(i):{"done":True} for i in range(1,9)}}},"certs":[],
      "migrated":False,"settings":{"mode":"preview","dwell":0,"gate":"voice","voice":"hyunsu"}}
from playwright.sync_api import sync_playwright
threading.Thread(target=lambda: serve(PORT).serve_forever(),daemon=True).start(); time.sleep(0.4)
rows=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=CHROME,args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
    for label,(w,h) in (('390x844',(390,844)),('1440x900',(1440,900))):
        pg=b.new_page(viewport={'width':w,'height':h})
        errs=[]; pg.on('pageerror',lambda e: errs.append(str(e)))
        pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/hire8/1')
        pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(SEED)); pg.reload(); pg.wait_for_timeout(1800)
        pg.evaluate("() => EDU.toggleTts()"); pg.wait_for_timeout(600)
        for i in (2,8,11,13):
            pg.evaluate("i => EDU.jumpSlide(i-1)", i); pg.wait_for_timeout(120)
            cnt="() => { const r=[...document.querySelectorAll('#slideInner .rv')]; return {total:r.length, in:r.filter(e=>e.classList.contains('in')).length}; }"
            a=pg.evaluate(cnt); pg.wait_for_timeout(1500); c=pg.evaluate(cnt)
            pg.wait_for_timeout(3500); d=pg.evaluate(cnt)
            pg.screenshot(path=os.path.join(OUT,f'reveal_{label}_s{i:02d}_mid.png'))
            rows.append({'viewport':label,'slide':i,'t120ms':a,'t1.6s':c,'t5.1s':d,'errors':errs})
            print(label,i,a,c,d)
        pg.close()
    b.close()
json.dump({'checked_at':'2026-12-13','rows':rows},open(os.path.join(OUT,'reveal.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
