#!/usr/bin/env python3
"""제1교시(A안 플레이어) 나레이션 음성 생성 · 문장 경계 실측

무엇을 하나
  1) data/edu/plan-a/hire8-l1.json 의 slides[].narration 을 문장 단위로 나눈다.
  2) 각 슬라이드 나레이션을 여성(ko-KR-SunHiNeural)·남성(ko-KR-InJoonNeural) 음성으로 합성해
     assets/audio/hire8/l1/{f|m}-{nn}.mp3 로 저장한다. (Edge 낭독 뉴럴 음성 · 무료)
  3) 합성할 때 돌아오는 단어 경계(WordBoundary) 오프셋으로 **실제 문장 시작 시각**을 잰다.
     글자 수 비례로 나누지 않는다(요구사항: 실제 음성의 시간·쉼 구간 기준).
  4) 그 값을 slides[].audio.{f|m} = [문장1 시작, …, 파일 끝] 에 기록한다.
     플레이어(js/edu-plan-a.js)는 이 배열로 자막·본문 하이라이트·시크를 맞춘다.

쓰는 법
  pip install edge-tts        # 외부 키 불필요
  python3 scripts/edu_plan_a_audio.py [--slide 3] [--voice f]

다시 만들 때
  · 대본(narration)을 고치면 그 슬라이드의 문장 수와 큐(state.cues) 수가 같아야 한다.
  · 음성 엔진·속도를 바꾸면 반드시 이 스크립트로 전체를 다시 만들어야 한다.
"""
import argparse, asyncio, difflib, json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data/edu/plan-a/hire8-l1.json')
OUTDIR = os.path.join(ROOT, 'assets/audio/hire8/l1')
VOICES = {'f': 'ko-KR-SunHiNeural', 'm': 'ko-KR-InJoonNeural'}
RATE = '+0%'          # 1.0배속 (법정 1교시 나레이션 분량 계산 기준)


def sentences(text):
    return [x for x in re.split(r'(?<=[.!?…])\s+', text.strip()) if x]


def duration(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                          '-of', 'default=nw=1:nk=1', path], capture_output=True, text=True).stdout.strip()
    return round(float(out), 2) if out and out != 'N/A' else None


def norm(s):
    return re.sub(r'[^\w가-힣]', '', s).lower()


def align(tokens, words):
    """단어 경계가 문장부호·숫자 때문에 1:1이 아닐 때 순서를 유지한 채 대응시킨다."""
    a = [norm(t) for t in tokens]
    b = [norm(w[2]) for w in words]
    mapping = [None] * len(a)
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == 'equal':
            for k in range(i2 - i1):
                mapping[i1 + k] = j1 + k
        else:
            for i in range(i1, i2):
                mapping[i] = min(j1, len(b) - 1)
    return mapping


async def synth(text, voice, path):
    import edge_tts
    last = None
    for attempt in range(4):
        try:
            com = edge_tts.Communicate(text, voice, rate=RATE, boundary='WordBoundary')
            audio, words = bytearray(), []
            async for ch in com.stream():
                if ch['type'] == 'audio':
                    audio += ch['data']
                elif ch['type'] == 'WordBoundary':
                    words.append((ch['offset'], ch['duration'], ch['text']))
            if len(audio) < 5000:
                raise RuntimeError('audio too short')
            with open(path, 'wb') as f:
                f.write(audio)
            return words
        except Exception as e:                     # 네트워크 흔들림 대비 재시도
            last = e
            print('  retry %d: %r' % (attempt, e))
            await asyncio.sleep(2 + attempt * 2)
    raise RuntimeError('tts failed: %r' % last)


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--slide', type=int, help='이 슬라이드만 다시 만든다')
    ap.add_argument('--voice', choices=['f', 'm'], help='이 목소리만 다시 만든다')
    args = ap.parse_args()

    data = json.load(open(DATA, encoding='utf-8'))
    os.makedirs(OUTDIR, exist_ok=True)
    for sl in data['slides']:
        if args.slide and sl['no'] != args.slide:
            continue
        sents = sentences(sl['narration'])
        if len(sents) != len(sl['cues']):
            sys.exit('슬라이드 %d: 나레이션 문장 %d개 ≠ 화면 큐 %d개' % (sl['no'], len(sents), len(sl['cues'])))
        cum, acc = [], 0
        for s in sents:
            cum.append(acc)
            acc += len(s.split())
        tokens = sl['narration'].split()
        sl.setdefault('audio', {})
        sl.setdefault('audioMeta', {})
        for vid, vname in VOICES.items():
            if args.voice and vid != args.voice:
                continue
            path = os.path.join(OUTDIR, '%s-%02d.mp3' % (vid, sl['no']))
            words = await synth(sl['narration'], vname, path)
            mapping = align(tokens, words)
            starts = [0.0] + [round(words[mapping[c]][0] / 1e7, 2) for c in cum[1:]]
            dur = duration(path)
            sl['audio'][vid] = starts + [dur]
            sl['audioMeta'][vid] = {'dur': dur, 'method': 'word-boundary', 'words': len(words),
                                    'cueCount': len(sents)}
            print('slide %02d %s  %s초  %s' % (sl['no'], vid, dur, sl['audio'][vid]))
            await asyncio.sleep(0.3)
    json.dump(data, open(DATA, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('저장:', DATA)


if __name__ == '__main__':
    asyncio.run(main())
