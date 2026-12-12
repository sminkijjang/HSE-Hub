#!/usr/bin/env python3
"""
full-page 렌더 캡처 + 픽셀 비교 (PR #8 증거용)

절차(모든 트리·페이지 동일):
  1) 로컬 정적 서버(http.server)로 트리를 띄우고 Chromium headless(DPR 1)로 연다.
  2) img[loading=lazy] → eager 로 바꾸고, 페이지 끝까지 스크롤했다가 맨 위로 돌아온다.
  3) 모든 <img> 의 complete && naturalWidth>0 을 최대 20초 기다린다(깨진 이미지 수 기록).
  4) document.fonts.ready, transition/animation 무력화(캐럿·애니메이션 편차 제거).
  5) full_page 스크린샷(PNG).
비교: 두 PNG 의 겹치는 영역에서 채널별 최대 차이 > THRESHOLD(14/255) 인 픽셀 비율(%).
      높이가 다르면 짧은 쪽 기준으로 겹치는 부분만 비교하고 두 높이를 함께 기록한다.
"""
import json, os, subprocess, sys, socket, time, argparse
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

THRESHOLD = 14

SETTLE = r"""
async () => {
  // 웹폰트(Noto Sans KR, display=swap) 교체 타이밍이 캡처 편차를 만들므로
  // 모든 @font-face 를 강제로 로드한 뒤에 잰다(이 단계가 없으면 같은 트리도 1~2% 흔들린다).
  await Promise.race([
    Promise.all([...document.fonts].map(f => f.load().catch(() => {}))),
    new Promise(r => setTimeout(r, 8000))
  ]);
  if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) {} }
  document.querySelectorAll('img[loading=lazy]').forEach(i => { i.loading = 'eager'; i.decoding = 'sync'; });
  window.scrollTo(0, document.documentElement.scrollHeight);
  await new Promise(r => setTimeout(r, 600));
  window.scrollTo(0, 0);
  await new Promise(r => setTimeout(r, 600));
  const imgs = [...document.images];
  await Promise.race([
    Promise.all(imgs.map(i => (i.complete ? Promise.resolve() :
      new Promise(res => { i.addEventListener('load', res, {once:true}); i.addEventListener('error', res, {once:true}); })))),
    new Promise(r => setTimeout(r, 20000))
  ]);
  const st = document.createElement('style');
  st.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}';
  document.head.appendChild(st);
  await new Promise(r => setTimeout(r, 800));
  return {broken: imgs.filter(i => !i.complete || i.naturalWidth === 0).length,
          imgs: imgs.length,
          fontsLoaded: [...document.fonts].filter(f => f.status !== 'unloaded').length,
          height: document.documentElement.scrollHeight};
}
"""


def wait_port(port, timeout=15):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), 0.3):
                return True
        except OSError:
            time.sleep(0.1)
    return False


def free_port(start=8970):
    for p in range(start, start + 100):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", p))
            return p
        except OSError:
            continue
    raise RuntimeError("no port")


def compare(a, b, threshold=THRESHOLD):
    A = Image.open(a).convert("RGB")
    B = Image.open(b).convert("RGB")
    w = min(A.width, B.width)
    h = min(A.height, B.height)
    a_ = np.asarray(A.crop((0, 0, w, h)), dtype=np.int16)
    b_ = np.asarray(B.crop((0, 0, w, h)), dtype=np.int16)
    d = np.abs(a_ - b_).max(axis=2)
    mask = d > threshold
    total = mask.size
    body = mask[120:, :] if h > 120 else mask
    out = {
        "size": [w, h], "heights": [A.height, B.height],
        "diffPct": round(float(mask.sum()) / total * 100, 3),
        "diffBodyPct": round(float(body.sum()) / body.size * 100, 3),
        "diffPixels": int(mask.sum()),
    }
    return out, mask


def diff_image(a, b, mask, path):
    A = np.asarray(Image.open(a).convert("RGB"), dtype=np.uint8)[:mask.shape[0], :mask.shape[1]].copy()
    # 차이 픽셀을 붉게 강조
    A[mask] = [255, 0, 0]
    Image.fromarray(A).save(path, optimize=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--trees", required=True)   # name=path,...
    ap.add_argument("--vp", required=True)      # 1440x900
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    W, H = [int(x) for x in args.vp.split("x")]
    trees = dict(t.split("=", 1) for t in args.trees.split(","))
    servers = {}
    shots = {}
    for name, root in trees.items():
        port = free_port()
        proc = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                                cwd=os.path.abspath(root), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        wait_port(port)
        servers[name] = (proc, f"http://127.0.0.1:{port}")
    meta = {"vp": args.vp, "threshold": THRESHOLD, "trees": list(trees), "shots": {}, "broken": {}}
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(headless=True)
            meta["chromium"] = b.version
            for name, (_proc, base) in servers.items():
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=1)
                for pg in ["index.html", "edu.html", "risk.html", "jsa.html"]:
                    p = ctx.new_page()
                    p.goto(f"{base}/{pg}", wait_until="load", timeout=60000)
                    info = p.evaluate(SETTLE)
                    key = f"{name}:{pg}@{args.vp}"
                    path = os.path.join(args.out, f"{name}_{pg.replace('.html','')}_{args.vp}.png")
                    p.screenshot(path=path, full_page=True)
                    shots[key] = path
                    meta["broken"][key] = info
                    print(key, info, os.path.getsize(path), flush=True)
                    p.close()
                ctx.close()
            b.close()
    finally:
        for proc, _ in servers.values():
            proc.terminate()
    meta["shots"] = shots
    json.dump(meta, open(os.path.join(args.out, f"shots-{args.vp}.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
