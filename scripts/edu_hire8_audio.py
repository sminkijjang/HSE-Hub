#!/usr/bin/env python3
"""채용 시 안전보건교육 — 슬라이드 음성 생성 · 문장 경계 실측 (Edge TTS)

무엇을 하나
  1) data/edu/hire8/l{N}.json 의 slides[].narration 을 여성(ko-KR-SunHiNeural)·남성(ko-KR-InJoonNeural)으로
     **슬라이드 전체를 한 호흡으로** 합성한다(문장마다 끊지 않는다).
  2) assets/audio/hire8/l{N}/{f|m}-{nn}.mp3 로 저장하고, 배포 용량을 줄이려 24kbps mono 로 다시 인코딩한다.
  3) 문장 시작 시각은 글자 수 추정이 아니라 **합성된 음성의 단어 경계(WordBoundary) 오프셋**에서 잰다.
  4) slides[].audio.{f|m} = [문장1 시작, …, 파일 끝] 로 기록한다. 플레이어는 이 배열로
     자막·본문 하이라이트·도해 포커스·표 행 하이라이트를 맞춘다.

쓰는 법
  python3 scripts/edu_hire8_audio.py --lesson 1
  python3 scripts/edu_hire8_audio.py --lesson 1 --voice f --slide 3
  python3 scripts/edu_hire8_audio.py --all
"""
import argparse, asyncio, hashlib, json, os, re, subprocess, sys
import edge_tts

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data/edu/hire8')
VOICES = {'f': 'ko-KR-SunHiNeural', 'm': 'ko-KR-InJoonNeural'}
RATE = '+0%'
BITRATE = '24k'


def sentences(text):
    parts = re.split(r'(?<=[.!?…])\s+', text.strip())
    return [p.strip() for p in parts if p.strip()]


def norm(s):
    return re.sub(r'[^0-9A-Za-z가-힣]', '', s).lower()


def load_side(outdir):
    p = os.path.join(outdir, 'audio.json')
    if os.path.exists(p):
        try:
            return json.load(open(p, encoding='utf-8'))
        except Exception:
            return {}
    return {}


def save_side(outdir, side):
    json.dump(side, open(os.path.join(outdir, 'audio.json'), 'w', encoding='utf-8'), ensure_ascii=False)


def ffdur(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                          '-of', 'default=nw=1:nk=1', path], capture_output=True, text=True).stdout.strip()
    return round(float(out), 2) if out and out != 'N/A' else None


def transcode(src, dst):
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', src, '-ac', '1', '-ar', '22050',
                    '-codec:a', 'libmp3lame', '-b:a', BITRATE, dst], check=True)


async def synth(text, voice, path):
    last = None
    for attempt in range(4):
        try:
            com = edge_tts.Communicate(text, voice, rate=RATE, boundary='WordBoundary')
            audio, words = bytearray(), []
            async for ch in com.stream():
                if ch['type'] == 'audio':
                    audio += ch['data']
                elif ch['type'] == 'WordBoundary':
                    words.append((ch['offset'] / 1e7, ch['duration'] / 1e7, ch['text']))
            if len(audio) < 5000:
                raise RuntimeError('audio too short')
            tmp = path + '.raw.mp3'
            with open(tmp, 'wb') as f:
                f.write(audio)
            transcode(tmp, path)
            os.remove(tmp)
            return words
        except Exception as e:  # 네트워크 흔들림 대비 재시도
            last = e
            print(f'   retry {attempt + 1}: {type(e).__name__} {e}')
            await asyncio.sleep(2 + attempt * 2)
    raise RuntimeError(f'tts failed: {last!r}')


def sentence_times(narr, words, chunks=None):
    """각 문장의 첫 단어를 단어 경계에서 찾아 시작 시각을 정한다(추정 금지)."""
    ss = chunks or sentences(narr)
    starts, wi = [], 0
    for si, s in enumerate(ss):
        toks = [norm(t) for t in s.split() if norm(t)]
        if not toks:
            starts.append(starts[-1] if starts else 0.0)
            continue
        want = toks[0]
        found = None
        for j in range(wi, len(words)):
            if norm(words[j][2]) == want:
                found = j
                break
        if found is None:
            for j in range(wi, len(words)):
                w = norm(words[j][2])
                if w and (w.startswith(want[:2]) or want.startswith(w[:2])):
                    found = j
                    break
        if found is None:
            found = wi
        starts.append(round(words[found][0], 2))
        wi = found + 1
    return ss, starts


async def do_lesson(no, only_voice=None, only_slide=None, jobs=4):
    path = os.path.join(DATA, f'l{no}.json')
    data = json.load(open(path, encoding='utf-8'))
    outdir = os.path.join(ROOT, data['audio']['dir'])
    os.makedirs(outdir, exist_ok=True)
    side = load_side(outdir)
    sem = asyncio.Semaphore(jobs)
    tasks = []

    async def one(sl, vid, vname):
        async with sem:
            narr = sl['narration']
            fn = os.path.join(outdir, f'{vid}-{sl["no"]:02d}.mp3')
            h = hashlib.sha1((vname + '|' + RATE + '|' + narr).encode()).hexdigest()[:16]
            cdir = os.path.join(outdir, '.cache')
            os.makedirs(cdir, exist_ok=True)
            cpath = os.path.join(cdir, f'{vid}-{sl["no"]:02d}.json')
            cache = {}
            if os.path.exists(cpath):
                try:
                    cache = json.load(open(cpath, encoding='utf-8'))
                except Exception:
                    cache = {}
            if cache.get('hash') == h and os.path.exists(fn):
                starts, dur, nwords = cache['starts'], cache['dur'], cache['words']
                print(f'  {no}-{sl["no"]:02d} {vid} {dur:6.1f}s  (캐시)')
            else:
                words = await synth(narr, vname, fn)
                ss2, starts = sentence_times(narr, words, sl.get('chunks'))
                dur = ffdur(fn)
                nwords = len(words)
                json.dump({'hash': h, 'starts': starts, 'dur': dur, 'words': nwords},
                          open(cpath, 'w', encoding='utf-8'), ensure_ascii=False)
                print(f'  {no}-{sl["no"]:02d} {vid} {dur:6.1f}s  문장 {len(starts)}  단어 {nwords}')
            sl.setdefault('audio', {})[vid] = starts + [dur]
            sl.setdefault('audioMeta', {})[vid] = {'dur': dur, 'method': 'word-boundary',
                                                   'words': nwords, 'bytes': os.path.getsize(fn)}
            ent = side.setdefault(str(sl['no']), {})
            ent['hash'] = hashlib.sha1(('|'.join(sl.get('chunks') or [])).encode()).hexdigest()[:16]
            ent.setdefault('audio', {})[vid] = starts + [dur]
            ent.setdefault('audioMeta', {})[vid] = {'dur': dur, 'method': 'word-boundary',
                                                    'words': nwords, 'bytes': os.path.getsize(fn)}
            save_side(outdir, side)

    for sl in data['slides']:
        if only_slide and sl['no'] != only_slide:
            continue
        ss = sl.get('chunks') or sentences(sl['narration'])
        if len(ss) != len(sl['cues']):
            print(f'  ✗ 슬라이드 {sl["no"]}: 문장 {len(ss)}개 ≠ 큐 {len(sl["cues"])}개')
            sys.exit(1)
        for vid, vname in VOICES.items():
            if only_voice and vid != only_voice:
                continue
            tasks.append(one(sl, vid, vname))
    for i in range(0, len(tasks), jobs):
        await asyncio.gather(*tasks[i:i + jobs])
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    dur_f = sum((s.get('audioMeta', {}).get('f', {}) or {}).get('dur', 0) for s in data['slides'])
    dur_m = sum((s.get('audioMeta', {}).get('m', {}) or {}).get('dur', 0) for s in data['slides'])
    print(f'제{no}교시 음성 완료 — 여성 {dur_f/60:.1f}분 · 남성 {dur_m/60:.1f}분')
    idx_path = os.path.join(DATA, 'index.json')
    if os.path.exists(idx_path):
        idx = json.load(open(idx_path, encoding='utf-8'))
        for l in idx['lessons']:
            if l['no'] == no:
                l['audioMin'] = round(dur_f / 60, 1)
                l['audioMinM'] = round(dur_m / 60, 1)
        json.dump(idx, open(idx_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lesson', type=int)
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--voice', choices=['f', 'm'])
    ap.add_argument('--slide', type=int)
    ap.add_argument('--jobs', type=int, default=4)
    a = ap.parse_args()
    if a.all:
        nos = sorted(int(re.search(r'l(\d+)\.json', f).group(1))
                     for f in os.listdir(DATA) if re.fullmatch(r'l\d+\.json', f))
    elif a.lesson:
        nos = [a.lesson]
    else:
        sys.exit('--lesson N 또는 --all')
    for no in nos:
        await do_lesson(no, a.voice, a.slide, a.jobs)


if __name__ == '__main__':
    asyncio.run(main())
