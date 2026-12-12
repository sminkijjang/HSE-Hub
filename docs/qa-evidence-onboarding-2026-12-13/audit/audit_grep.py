#!/usr/bin/env python3
"""rev.4 전수 grep 감사 (rev.3 스크립트의 두 결함 수정)

수정 1) 마크다운 강조(`**제92조`)가 조문 접두어 인식을 깨뜨려 '허용 밖 조문'으로 오탐되던 문제
수정 2) 보고서가 자기 자신의 감사 표에 쓴 '멈춤' 단어를 다시 세어 수치가 실행마다 달라지던 자기참조 문제
      → docs 그룹의 '멈춤' 집계는 감사 메타 문장을 제외하고, 코스 산출물(JSON/SVG/PPTX)만 집계한다.

결과: docs/qa-evidence-onboarding-2026-12-13/audit/grep-audit.json + .md
"""
import json, os, re, zipfile
ROOT=os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../..'))
OUT=os.path.join(ROOT,'docs/qa-evidence-onboarding-2026-12-13/audit')
OLD_PATTERNS=['멈춤 → 알림','멈춤→알림','알림 → 대피','알림→대피','멈춤·알림·대피',
              '중지 → 알림','중지→알림','알림 후 대피','보고 후 대피','먼저 알리고 대피']
ALLOWED={'산업안전보건법':{6,29,31,33,36,52,110,111,114,115},'시행규칙':{26},'안전보건규칙':{92},'규칙':{92}}
ART_RE=re.compile(r'(산업안전보건법|안전보건규칙|시행규칙|규칙)?[\s*`]*제\s*(\d+)\s*조')
AUDIT_META=('옛 순서','멈춤→','멈춤·알림',"'멈춤'")

def strip_md(t): return t.replace('**','').replace('`','')

def texts_json():
    d=json.load(open(os.path.join(ROOT,'data/edu/common.json'),encoding='utf-8'))
    m=d['courses']['hire8']['modules'][0]; out=[]
    for i,s in enumerate(m['slides'],1):
        out.append((f'json:slide{i}:title',s['title']))
        out.append((f'json:slide{i}:board',json.dumps(s.get('board',{}),ensure_ascii=False)))
        out.append((f'json:slide{i}:narration',s.get('narration','')))
    return out

def texts_svg():
    s=open(os.path.join(ROOT,'js/edu-svg.js'),encoding='utf-8').read(); out=[]
    for key in ('onb-rights','onb-stop5','onb-estop'):
        m=re.search(r'D\["%s"\] = "(.*?)";\n'%key,s,re.S)
        if not m: continue
        out.append((f'svg:{key}',m.group(1).replace('\\"','"').replace('\\\\','\\')))
    return out

def texts_pptx():
    out=[]; p=os.path.join(ROOT,'docs/qa-evidence-onboarding-2026-12-13/pptx/HSE-Hub_채용시교육_제1교시.pptx')
    z=zipfile.ZipFile(p)
    for name in z.namelist():
        if re.match(r'ppt/(slides|notesSlides)/[^/]+\.xml$',name):
            xml=z.read(name).decode('utf-8')
            out.append((f'pptx:{os.path.basename(name)}',' '.join(re.findall(r'<a:t>(.*?)</a:t>',xml,re.S))))
    return out

def texts_docs():
    out=[]
    for f in ('docs/edu-onboarding-pilot-report.md','docs/edu-onboarding-pilot-media-credits.md',
              'docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md'):
        p=os.path.join(ROOT,f)
        if os.path.exists(p): out.append((f'doc:{os.path.basename(f)}',open(p,encoding='utf-8').read()))
    return out

def audit(label,texts,count_bare=True,skip_meta=False,count_cites=True):
    old=[]; cites={}; bad=[]
    for where,t in texts:
        tt=strip_md(t)
        for pat in OLD_PATTERNS:
            if where.startswith('doc:'): continue
            n=tt.count(pat)
            if n: old.append({'where':where,'pattern':pat,'count':n})
        for m in (ART_RE.finditer(tt) if count_cites else ()):
            law=m.group(1) or ''; no=int(m.group(2))
            if law in ('시행규칙','안전보건규칙','규칙'):
                ok=no in ALLOWED.get(law,ALLOWED['규칙']); key=f'{law} 제{no}조'
            else:
                ok=no in ALLOWED['산업안전보건법']; key=f'법 제{no}조'
            cites[key]=cites.get(key,0)+1
            if not ok: bad.append({'where':where,'cite':m.group(0).strip(),'no':no})
    bare=0
    if count_bare:
        for where,t in texts:
            lines=t.splitlines() or [t]
            for ln in lines:
                if skip_meta and any(k in ln for k in AUDIT_META): continue
                bare+=ln.count('멈춤')
    return {'source':label,'texts':len(texts),'counted':count_cites,'old_expr_hits':old,'bare_meomchum':bare,
            'citations':dict(sorted(cites.items(),key=lambda kv:(-kv[1],kv[0]))),
            'unexpected_citations':bad}

def main():
    os.makedirs(OUT,exist_ok=True)
    groups=[audit('json(제1교시 15장)',texts_json()),audit('svg(onb 도해 3종)',texts_svg()),
            audit('pptx(슬라이드17+노트17)',texts_pptx()),audit('docs(보고서·미디어·후보문서) — 집계 제외',texts_docs(),count_bare=False,skip_meta=True,count_cites=False)]
    # AI 생성 표기 확인 (JSON 캡션 / PPTX 텍스트)
    d=json.load(open(os.path.join(ROOT,'data/edu/common.json'),encoding='utf-8'))
    m=d['courses']['hire8']['modules'][0]
    caps={f'slide{i+1}':(s.get('board',{}).get('caption') or '') for i,s in enumerate(m['slides'])}
    imgs=[k for k,v in caps.items() if v]
    ai_ok=[k for k in imgs if 'AI 생성' in caps[k]]
    pptx_text=' '.join(t for w,t in texts_pptx() if w.startswith('pptx:slide'))
    checks={
      'ai_label_json_image_captions':{'total':len(imgs),'with_ai_label':len(ai_ok),'slides':{k:caps[k] for k in imgs}},
      'ai_label_pptx_occurrences':pptx_text.count('AI 생성'),
      'law_effective_2026_12_08':sum(t.count('2026.12.8')+t.count('2026-12-08') for _,t in texts_json()),
      'rule_amended_2026_12_02':sum(t.count('2026.12.2')+t.count('2026-12-02') for _,t in texts_json()),
      'case1_source_cbs':sum(t.count('CBS') for _,t in texts_json()),
      'case2_source_kh':sum(t.count('경향')+t.count('한겨레') for _,t in texts_json()),
      'laws_go_kr':sum(t.count('law.go.kr') for _,t in texts_json()),
    }
    svg_all=open(os.path.join(ROOT,'js/edu-svg.js'),encoding='utf-8').read().replace('\\"','"')
    outside={p:svg_all.count(p) for p in OLD_PATTERNS if svg_all.count(p)}
    total_old=sum(len(g['old_expr_hits']) for g in groups); total_bad=sum(len(g['unexpected_citations']) for g in groups)
    res={'generated_at':'2026-12-13','scope':'data/edu/common.json hire8.modules[0] · js/edu-svg.js onb-* · PPTX 17장+노트 · 문서 3종',
         'groups':groups,'checks':checks,'old_expr_total':total_old,
         'outside_lesson_svg':{'sequences':outside,'bare':svg_all.count('멈춤')},
         'unexpected_citation_total':total_bad}
    json.dump(res,open(os.path.join(OUT,'grep-audit.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
    L=['# rev.4 전수 grep 감사','',f"- 옛 순서 표현 잔존: **{total_old}건** (JSON·SVG·PPTX)",
       f"- 허용 목록 밖 조문 인용: **{total_bad}건**",
       f"- AI 생성 캡션: 이미지 캡션 {len(imgs)}개 중 **{len(ai_ok)}개**에 `AI 생성` 표기",'']
    for g in groups:
        L.append(f"## {g['source']} — 텍스트 {g['texts']}개")
        if not g.get('counted',True):
            L.append('- 이 그룹은 코스 산출물 인용을 그대로 옮기므로 조문·단어 집계에서 제외(참고용)')
            L.append('')
            continue
        L.append(f"- 옛 순서 표현: {len(g['old_expr_hits'])}건 · '멈춤' 단어(비순서): {g['bare_meomchum']}건")
        L.append('- 인용 조문: '+', '.join(f'{k} {v}회' for k,v in g['citations'].items()))
        if g['unexpected_citations']: L.append('- ⚠ 허용 밖: '+json.dumps(g['unexpected_citations'][:5],ensure_ascii=False))
        L.append('')
    L.append('## 이 교시 밖(공용 도해 전체) 참고')
    L.append(f"- js/edu-svg.js 전체 옛 순서 표현: {outside} · '멈춤' 단어: {svg_all.count('멈춤')}회 (stop-work 등 다른 교시용)")
    L.append(''); L.append('## 확인 항목')
    for k,v in checks.items():
        if k.startswith('ai_label_json'): L.append(f"- {k}: {v['with_ai_label']}/{v['total']} (슬라이드 {', '.join(v['slides'])})")
        else: L.append(f'- {k}: {v}')
    open(os.path.join(OUT,'grep-audit.md'),'w',encoding='utf-8').write('\n'.join(L)+'\n')
    print('\n'.join(L))
if __name__=='__main__': main()
