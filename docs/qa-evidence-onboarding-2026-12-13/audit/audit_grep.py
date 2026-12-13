#!/usr/bin/env python3
"""rev.7.1 전수 grep 감사 — 검사 범위와 제외 범위를 명시하고 자리표시자를 함께 센다.

검사 대상
  1) data/edu/common.json → courses.hire8.modules[0] 15장 (제목·board·나레이션)
  2) js/edu-svg.js → 이 교시가 쓰는 onb-* 도해 3종
  3) PPTX 17장 본문 + 발표자 노트
  4) 문서 4종(보고서·미디어 기록·사진 후보·시각자료 후보) — 조문·표현 검사만, 단어 집계는 제외(자기참조 방지)

제외 범위(명시)
  - git 이력·커밋 메시지·PR 본문 (저장소 파일이 아님)
  - docs/qa-evidence-onboarding-2026-12-13/ 아래 증거 원자료·감사 스크립트 (감사 대상이 아니라 감사 도구)
  - 같은 common.json의 다른 과정·모듈 (이 교시 밖 — 변경 없음은 semantic_diff.py로 증명)
  - js/edu-svg.js의 onb-* 외 공용 도해 (다른 교시용 — 참고 집계만)
  - node_modules·downloads·tmp·attachments·browser (빌드·임시 산출물)
  - 문서 그룹의 '멈춤' 단어 집계 (문서가 감사 결과를 인용하므로 자기참조가 됨)

수정 이력: rev.4는 제외 범위를 적지 않았고, 'AI 생성' 표기를 세는 검사였다.
rev.5는 교체 후 표기(자체 제작 도해 3/3, AI 생성 0)와 자리표시자 0을 검사한다.
rev.6는 안전 문구 교정으로 안전보건규칙 제95조(장갑) 인용을 허용 목록에 추가했다.
rev.7은 4·7·12장을 사실적 사진(AI 생성 WebP 3장)으로 바꾸면서, ① SVG 원본 3장 검사 대신
  사진 자산 3장의 존재·크기·SHA-256 검사, ② 캡션 '(교육용 이미지 · AI 생성)' 3/3 검사,
  ③ 회전체 주변 '맨손' 표현 0건 검사로 바꿨다(문서는 자기참조라 집계 제외).
rev.7.1은 검사 대상을 바꾸지 않고, scope 문자열의 문서 수(4종)를 실제 검사 대상과 맞추고
  메타의 이미지·버전 문구(권리·검토자 표기)만 갱신했다.

한계: 이 감사는 금지·필수 문자열과 인용 조문 번호의 존재만 센다. 문장의 의미, 조문 내용의
  정확성, 이미지의 내용·품질, 레이아웃은 검사하지 않는다(각각 수동 대조·layout_probe·육안).
"""
import hashlib, json, os, re, zipfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../..'))
OUT = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13/audit')
OLD_PATTERNS = ['멈춤 → 알림', '멈춤→알림', '알림 → 대피', '알림→대피', '멈춤·알림·대피',
                '중지 → 알림', '중지→알림', '알림 후 대피', '보고 후 대피', '먼저 알리고 대피']
ALLOWED = {'산업안전보건법': {6, 29, 31, 33, 36, 52, 110, 111, 114, 115}, '시행규칙': {26},
           '안전보건규칙': {92, 95}, '규칙': {92, 95}}
ART_RE = re.compile(r'(산업안전보건법|안전보건규칙|시행규칙|규칙)?[\s*`]*제\s*(\d+)\s*조')
AUDIT_META = ('옛 순서', '멈춤→', '멈춤·알림', "'멈춤'")
PLACEHOLDER_RE = re.compile(r'\b(TBD|TODO|FIXME|XXX|N/?A)\b|placeholder|자리\s*표시|미정|추후\s*기재|\.\.\.')
EXCLUDED_SCOPE = [
    'git 이력·커밋 메시지·PR 본문 (저장소 파일 아님)',
    'docs/qa-evidence-onboarding-2026-12-13/ 아래 증거 원자료·감사 스크립트',
    'data/edu/common.json 의 hire8.modules[0] 밖 과정·모듈 (변경 없음은 semantic_diff.py로 증명)',
    'js/edu-svg.js 의 onb-* 외 공용 도해 (참고 집계만)',
    'node_modules·downloads·tmp·attachments·browser (빌드·임시 산출물)',
    "문서 그룹의 '멈춤' 단어 집계 (감사 결과를 인용하는 자기참조 방지)",
    '마크다운 강조(**·`) 제거 후 검사, 코드블록 안의 명령·경로는 조문 검사에서 제외',
]


def strip_md(t):
    return t.replace('**', '').replace('`', '')


def texts_json():
    d = json.load(open(os.path.join(ROOT, 'data/edu/common.json'), encoding='utf-8'))
    m = d['courses']['hire8']['modules'][0]
    out = []
    for i, s in enumerate(m['slides'], 1):
        out.append((f'json:slide{i}:title', s['title']))
        out.append((f'json:slide{i}:board', json.dumps(s.get('board', {}), ensure_ascii=False)))
        out.append((f'json:slide{i}:narration', s.get('narration', '')))
    return out, m


def texts_svg():
    s = open(os.path.join(ROOT, 'js/edu-svg.js'), encoding='utf-8').read()
    out = []
    for key in ('onb-rights', 'onb-stop5', 'onb-estop'):
        m = re.search(r'D\["%s"\] = "(.*?)";\n' % key, s, re.S)
        if m:
            out.append((f'svg:{key}', m.group(1).replace('\\"', '"').replace('\\\\', '\\')))
    return out


PHOTOS = ('onb-briefing', 'onb-estop', 'onb-ppe')


def photo_assets():
    """rev.7 적용 사진 3장 — 파일 존재·바이트·SHA-256(바이너리라 텍스트 검사 대상은 아님)."""
    out = []
    for n in PHOTOS:
        rel = 'assets/edu/onboarding/%s.webp' % n
        p = os.path.join(ROOT, rel)
        ok = os.path.exists(p)
        data = open(p, 'rb').read() if ok else b''
        out.append({'name': n, 'path': rel, 'exists': ok, 'bytes': len(data),
                    'sha256': hashlib.sha256(data).hexdigest() if ok else None})
    return out


def texts_pptx():
    out = []
    p = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13/pptx/HSE-Hub_채용시교육_제1교시.pptx')
    z = zipfile.ZipFile(p)
    for name in z.namelist():
        if re.match(r'ppt/(slides|notesSlides)/[^/]+\.xml$', name):
            xml = z.read(name).decode('utf-8')
            out.append((f'pptx:{os.path.basename(name)}', ' '.join(re.findall(r'<a:t>(.*?)</a:t>', xml, re.S))))
    return out


def texts_docs():
    out = []
    for f in ('docs/edu-onboarding-pilot-report.md', 'docs/edu-onboarding-pilot-media-credits.md',
              'docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md',
              'docs/edu-onboarding-pilot-visual-candidates-2026-12-13.md',
              'docs/edu-onboarding-pilot-sign-audit-2026-12-13.md'):
        p = os.path.join(ROOT, f)
        if os.path.exists(p):
            out.append((f'doc:{os.path.basename(f)}', open(p, encoding='utf-8').read()))
    return out


def audit(label, texts, count_bare=True, skip_meta=False, count_cites=True):
    old, cites, bad = [], {}, []
    for where, t in texts:
        tt = strip_md(t)
        for pat in OLD_PATTERNS:
            if where.startswith('doc:'):
                continue
            n = tt.count(pat)
            if n:
                old.append({'where': where, 'pattern': pat, 'count': n})
        for m in (ART_RE.finditer(tt) if count_cites else ()):
            law = m.group(1) or ''
            no = int(m.group(2))
            if law in ('시행규칙', '안전보건규칙', '규칙'):
                ok = no in ALLOWED.get(law, ALLOWED['규칙'])
                key = f'{law} 제{no}조'
            else:
                ok = no in ALLOWED['산업안전보건법']
                key = f'법 제{no}조'
            cites[key] = cites.get(key, 0) + 1
            if not ok:
                bad.append({'where': where, 'cite': m.group(0).strip(), 'no': no})
    bare = 0
    if count_bare:
        for where, t in texts:
            for ln in (t.splitlines() or [t]):
                if skip_meta and any(k in ln for k in AUDIT_META):
                    continue
                bare += ln.count('멈춤')
    return {'source': label, 'texts': len(texts), 'counted': count_cites,
            'old_expr_hits': old, 'bare_meomchum': bare,
            'citations': dict(sorted(cites.items(), key=lambda kv: (-kv[1], kv[0]))),
            'unexpected_citations': bad}


def placeholders(texts, strip_code=False):
    hits = []
    for where, t in texts:
        tt = re.sub(r'`[^`]*`', ' ', t) if strip_code else t  # 문서의 백틱 인용 구간 제외(자기참조 방지)
        tt = strip_md(tt)
        for m in PLACEHOLDER_RE.finditer(tt):
            token = m.group(0)
            # 문서는 감사 결과('자리표시자 0건')를 인용하므로 그 낱말 자체는 문서에서 세지 않는다
            if where.startswith('doc:') and token.replace(' ', '').startswith('자리표시'):
                continue
            hits.append({'where': where, 'token': token, 'near': tt[max(0, m.start() - 20):m.start() + 24]})
    return hits


def main():
    os.makedirs(OUT, exist_ok=True)
    json_texts, m = texts_json()
    svg_texts = texts_svg()
    photos = photo_assets()
    pptx_texts = texts_pptx()
    doc_texts = texts_docs()
    groups = [audit('json(제1교시 15장)', json_texts),
              audit('svg(onb 인라인 도해 3종 — 권리·의무/5단계/비상정지)', svg_texts),
              audit('pptx(슬라이드17+노트17)', pptx_texts),
              audit('docs(보고서·미디어·후보·시각자료 문서) — 단어 집계 제외', doc_texts,
                    count_bare=False, skip_meta=True, count_cites=False)]

    caps = {f'slide{i + 1}': (s.get('board', {}).get('caption') or '') for i, s in enumerate(m['slides'])}
    imgs = [k for k, v in caps.items() if v]
    own = [k for k in imgs if '자체 제작 도해' in caps[k]]
    ai_left = [k for k in imgs if '(교육용 이미지 · AI 생성)' in caps[k]]
    bare_hand = sum(t.count('맨손') for w, t in json_texts) + sum(t.count('맨손') for w, t in svg_texts)
    bare_hand += sum(t.count('맨손') for w, t in pptx_texts)
    pptx_text = ' '.join(t for w, t in pptx_texts if w.startswith('pptx:slide'))
    pptx_notes = ' '.join(t for w, t in pptx_texts if w.startswith('pptx:notesSlide'))
    meta1 = {x['k']: x['v'] for x in m['slides'][0]['board'].get('meta', [])}
    meta15 = {x['k']: x['v'] for x in m['slides'][14]['board'].get('meta', [])}
    checks = {
        'caption_total_image_slides': len(imgs),
        'caption_with_own_diagram_label': {'count': len(own), 'slides': {k: caps[k] for k in imgs}},
        'caption_with_ai_label': {'count': len(ai_left), 'slides': ai_left},
        'caption_with_own_diagram_label_count': len(own),
        'pptx_own_diagram_mentions': pptx_text.count('자체 제작 도해') + pptx_notes.count('자체 제작 도해'),
        'pptx_ai_label_mentions': pptx_text.count('AI 생성') + pptx_notes.count('AI 생성'),
        'bare_hand_mentions_json_svg_pptx': bare_hand,
        'photo_assets': photos,
        'photo_assets_ok': all(p['exists'] and p['bytes'] > 30000 for p in photos),
        'reviewer_pc_meta': meta1.get('검토자'), 'reviewer_last_meta': meta15.get('검토자'),
        'reviewer_ok': (meta1.get('검토자') or '').startswith('미지정') and (meta15.get('검토자') or '').startswith('미지정'),
        'law_effective_2026_12_08': sum(t.count('2026.12.8') for _, t in json_texts),
        'rule_amended_2026_12_02': sum(t.count('2026.12.2') for _, t in json_texts),
        'case1_source_cbs': sum(t.count('CBS') for _, t in json_texts),
        'case2_source_kh': sum(t.count('경향') + t.count('한겨레') for _, t in json_texts),
        'laws_go_kr': sum(t.count('law.go.kr') for _, t in json_texts),
    }
    ph = {'json': placeholders(json_texts), 'svg': placeholders(svg_texts),
          'pptx': placeholders(pptx_texts), 'docs': placeholders(doc_texts, strip_code=True)}
    svg_all = open(os.path.join(ROOT, 'js/edu-svg.js'), encoding='utf-8').read().replace('\\"', '"')
    outside_svg = {p: svg_all.count(p) for p in OLD_PATTERNS if svg_all.count(p)}
    total_old = sum(len(g['old_expr_hits']) for g in groups)
    total_bad = sum(len(g['unexpected_citations']) for g in groups)
    total_ph = sum(len(v) for v in ph.values())
    res = {
        'generated_at': '2026-12-13', 'rev': 'rev.8',
        'scope': ['data/edu/common.json hire8.modules[0] 15장', 'js/edu-svg.js onb-* 3종',
                  'assets/edu/onboarding/onb-*.webp 3장(파일·해시)', 'PPTX 17장 본문+노트', '문서 5종(조문·표현만)'],
        'excluded_scope': EXCLUDED_SCOPE,
        'groups': groups, 'checks': checks,
        'placeholders': ph, 'placeholder_total': total_ph,
        'old_expr_total': total_old, 'unexpected_citation_total': total_bad,
        'outside_lesson_svg': {'sequences': outside_svg, 'bare_meomchum': svg_all.count('멈춤'),
                               'note': '이 교시 밖 공용 도해(다른 교시용) 참고 집계 — 판정에 쓰지 않음'}, 'pass': (total_old == 0 and total_bad == 0 and total_ph == 0
                                           and len(own) == 0 and len(ai_left) == len(imgs) == 3
                                           and bare_hand == 0 and checks['photo_assets_ok']
                                           and checks['reviewer_ok']),
    }
    json.dump(res, open(os.path.join(OUT, 'grep-audit.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    L = ['# rev.8 전수 grep 감사', '',
         f"- 옛 순서 표현 잔존: **{total_old}건** (JSON·SVG·PPTX)", f"- 허용 목록 밖 조문 인용: **{total_bad}건**",
         f"- 자리표시자(TBD·TODO·N/A·placeholder·미정·추후 기재·...): **{total_ph}건**",
         f"- 이미지 캡션 '(교육용 이미지 · AI 생성)' 표기: **{len(ai_left)}/{len(imgs)}**, '자체 제작 도해' 표기: **{len(own)}건**",
         f"- 회전체 주변 '맨손' 표현(JSON·SVG·PPTX): **{bare_hand}건**",
         '- 적용 사진 3장: ' + ', '.join(f"{p['name']} {p['bytes']}B" for p in photos),
         f"- 검토자 값: 웹/PPTX 메타 `{checks['reviewer_pc_meta']}`", '', '## 검사 범위', '']
    for s in res['scope']:
        L.append(f'- {s}')
    L += ['', '## 제외 범위(명시)', '']
    for s in EXCLUDED_SCOPE:
        L.append(f'- {s}')
    L.append('')
    for g in groups:
        L.append(f"## {g['source']} — 텍스트 {g['texts']}개")
        if not g.get('counted', True):
            L.append('- 조문·단어 집계에서 제외(참고용). 문서가 감사 결과를 인용하므로 자기참조를 막는다.')
            L.append('')
            continue
        L.append(f"- 옛 순서 표현: {len(g['old_expr_hits'])}건 · '멈춤' 단어(비순서): {g['bare_meomchum']}건")
        L.append('- 인용 조문: ' + ', '.join(f'{k} {v}회' for k, v in g['citations'].items()))
        if g['unexpected_citations']:
            L.append('- 허용 밖: ' + json.dumps(g['unexpected_citations'][:5], ensure_ascii=False))
        L.append('')
    L.append('## 자리표시자')
    L.append(f'- 합계 {total_ph}건 (json {len(ph["json"])} · svg {len(ph["svg"])} · pptx {len(ph["pptx"])} · docs {len(ph["docs"])})')
    L.append('')
    L.append('## 확인 항목')
    for k, v in checks.items():
        if k == 'caption_with_own_diagram_label':
            L.append(f"- {k}: {v['count']}/{checks['caption_total_image_slides']}")
        elif k == 'caption_with_ai_label':
            L.append(f"- {k}: {v['count']}/{checks['caption_total_image_slides']}건")
        elif k == 'photo_assets':
            L.append(f"- {k}: {len(v)}장 (경로·바이트는 grep-audit.json)")
        else:
            L.append(f'- {k}: {v}')
    L.append('')
    L.append(f"## 판정 — {'PASS' if res['pass'] else 'FAIL'}")
    open(os.path.join(OUT, 'grep-audit.md'), 'w', encoding='utf-8').write('\n'.join(L) + '\n')
    print('\n'.join(L))


if __name__ == '__main__':
    main()
