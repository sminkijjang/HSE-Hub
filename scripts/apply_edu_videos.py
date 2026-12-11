#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""HSE-Hub 안전교육 LMS — 공단 공식 유튜브 영상 메타데이터 주입.

`deliverables/2026-12-11-edu-videos/verified-videos.json` (oEmbed 200 검증 완료 113편)을
data/edu/common.json · data/edu/jobs/*.json · data/edu/catalog.json 에 넣습니다.

  · 과정 JSON: videos[], newest_video, video_coverage, video_note
  · 교시(module): video (그 교시에 맞는 대표 영상 1편)
  · catalog.json: video_count, video_coverage, video_primary (목록·상세 버튼용 경량 필드)

사용: python3 scripts/apply_edu_videos.py
"""
import glob
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = '/workspace/deliverables/2026-12-11-edu-videos/verified-videos.json'

GAP_NOTE = {
    'hyperbaric': '안전보건공단 채널에 이 주제의 공식 영상이 없습니다. 자체 교안과 KOSHA GUIDE로 보완하세요.',
}
PARTIAL_NOTE = '공단에 이 작업 자체를 다룬 영상은 없어 인접 주제·사고사례 영상을 함께 배치했습니다.'


def slim(v):
    return {
        'youtube_id': v['youtube_id'],
        'url': v['url'],
        'embed_url': 'https://www.youtube-nocookie.com/embed/' + v['youtube_id'],
        'title': v['title'],
        'channel': v['channel'],
        'channel_url': v.get('channel_url', ''),
        'duration': v.get('duration', ''),
        'published': v.get('published_approx') or v.get('published_date') or '',
        'role': v.get('role', ''),
        'relevance': v.get('relevance', ''),
        'module': v.get('module'),
        'note': v.get('note', ''),
    }


def main():
    src = json.load(open(SRC))
    courses = {c['course_id']: c for c in src['courses']}
    courses.update(src['common'])

    cat_path = os.path.join(ROOT, 'data', 'edu', 'catalog.json')
    cat = json.load(open(cat_path))
    cat_index = {}
    for c in cat.get('courses', []) + cat.get('extras', []):
        cat_index[c['id']] = c

    total = 0
    for p in ['data/edu/common.json'] + sorted(glob.glob('data/edu/jobs/*.json')):
        full = os.path.join(ROOT, p)
        d = json.load(open(full))
        if 'courses' in d:
            items = list(d['courses'].items())
        else:
            items = [(d['id'], d)]
        for cid, co in items:
            v = courses.get(cid)
            if not v:
                continue
            vs = [slim(x) for x in v.get('videos', [])]
            co['videos'] = vs
            co['video_coverage'] = v.get('coverage', 'full')
            co['newest_video'] = v.get('newest_video')
            if v.get('coverage') == 'gap':
                co['video_note'] = GAP_NOTE.get(cid, '공단 공식 영상이 없습니다.')
            elif v.get('coverage') == 'partial':
                co['video_note'] = PARTIAL_NOTE
            else:
                co.pop('video_note', None)
            # 교시별 대표 영상
            by_mod = {}
            for x in vs:
                m = x.get('module')
                if m and m not in by_mod:
                    by_mod[m] = x
            primary = next((x for x in vs if x.get('role') == 'primary'), vs[0] if vs else None)
            for i, m in enumerate(co.get('modules', []), 1):
                pick = by_mod.get(i) or by_mod.get(m.get('no')) or primary
                if pick:
                    m['video'] = pick
                else:
                    m.pop('video', None)
            total += len(vs)
            entry = cat_index.get(cid)
            if entry is not None:
                entry['video_count'] = len(vs)
                entry['video_coverage'] = v.get('coverage', 'full')
                if primary:
                    entry['video_primary'] = {
                        'youtube_id': primary['youtube_id'],
                        'title': primary['title'],
                        'duration': primary.get('duration', ''),
                        'published': primary.get('published', ''),
                        'channel': primary.get('channel', ''),
                    }
        with open(full, 'wb') as f:
            f.write(json.dumps(d, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    with open(cat_path, 'wb') as f:
        f.write(json.dumps(cat, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    print('videos attached:', total)


if __name__ == '__main__':
    main()
