#!/usr/bin/env python3
"""rev.4 — common.json 의미(구조) 단위 diff: origin/main vs 현재 브랜치.

증명 목표: `courses.hire8.modules[0]` 외에 최상위 키·과정·모듈·슬라이드가 1개도 바뀌지 않았다.
"""
import hashlib, json, subprocess, sys, os
ROOT=os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../..'))
OUT=os.path.join(ROOT,'docs/qa-evidence-onboarding-2026-12-13/audit/common_json_semantic_diff.json')

def sha(obj):
    return hashlib.sha256(json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()

def load_git(ref):
    raw=subprocess.check_output(['git','-C',ROOT,'show',f'{ref}:data/edu/common.json'])
    return json.loads(raw.decode('utf-8')), hashlib.sha256(raw).hexdigest()

base,braw=load_git('origin/main')
head,hraw=open(os.path.join(ROOT,'data/edu/common.json'),'rb').read(),None
hraw=hashlib.sha256(open(os.path.join(ROOT,'data/edu/common.json'),'rb').read()).hexdigest()
head=json.loads(open(os.path.join(ROOT,'data/edu/common.json'),encoding='utf-8').read())

TARGET=('courses','hire8','modules',0)
def path_is_target(p):
    return tuple(p)==TARGET

def walk(a,b,path=(),out=None):
    """경로 단위로 다른 지점을 수집. 리스트는 인덱스 단위."""
    if out is None: out=[]
    if type(a)!=type(b):
        out.append({'path':list(path),'reason':'type','base':type(a).__name__,'head':type(b).__name__}); return out
    if isinstance(a,dict):
        for k in sorted(set(a)|set(b)):
            if k not in a: out.append({'path':list(path)+[k],'reason':'added'}); continue
            if k not in b: out.append({'path':list(path)+[k],'reason':'removed'}); continue
            walk(a[k],b[k],list(path)+[k],out)
    elif isinstance(a,list):
        if len(a)!=len(b):
            out.append({'path':list(path),'reason':'length','base':len(a),'head':len(b)})
        for i,(x,y) in enumerate(zip(a,b)):
            walk(x,y,list(path)+[i],out)
    else:
        if a!=b: out.append({'path':list(path),'reason':'value','base':a,'head':b})
    return out

diffs=walk(base,head)
# 모듈 단위 해시 비교
def module_hashes(d):
    res={}
    for cid,c in (d.get('courses') or {}).items():
        for i,m in enumerate(c.get('modules') or []):
            res[f'courses.{cid}.modules[{i}]']=sha(m)
    return res
bm,hm=module_hashes(base),module_hashes(head)
module_changes=[{'path':k,'base_sha':bm.get(k),'head_sha':hm.get(k)} for k in sorted(set(bm)|set(hm)) if bm.get(k)!=hm.get(k)]
# 최상위 키
top_changes=[]
for k in sorted(set(base)|set(head)):
    if k not in base: top_changes.append({'key':k,'state':'added'})
    elif k not in head: top_changes.append({'key':k,'state':'removed'})
    elif sha(base[k])!=sha(head[k]): top_changes.append({'key':k,'state':'changed','base_sha':sha(base[k]),'head_sha':sha(head[k])})
# courses 목록/모듈 수
courses=[]
for cid in sorted(set(base.get('courses',{}))|set(head.get('courses',{}))):
    bc=[m.get('no') or i+1 for i,m in enumerate((base.get('courses',{}).get(cid,{}) or {}).get('modules') or [])]
    hc=[m.get('no') or i+1 for i,m in enumerate((head.get('courses',{}).get(cid,{}) or {}).get('modules') or [])]
    courses.append({'course':cid,'base_modules':len(bc),'head_modules':len(hc),
                    'same_module_list':bc==hc,
                    'changed_modules':[x['path'] for x in module_changes if x['path'].startswith(f'courses.{cid}.')]})
# modules[0] 내부 슬라이드 단위
b0=base['courses']['hire8']['modules'][0]; h0=head['courses']['hire8']['modules'][0]
slides=[]
for i in range(max(len(b0['slides']),len(h0['slides']))):
    bs=b0['slides'][i] if i<len(b0['slides']) else None
    hs=h0['slides'][i] if i<len(h0['slides']) else None
    same=sha(bs)==sha(hs)
    changed=[]
    if not same:
        changed=[d['path'][4:] for d in walk(bs,hs,[]) ] if bs is not None and hs is not None else ['added/removed']
    slides.append({'slide':i+1,'kind':(hs or bs or {}).get('kind'),'same':same,
                   'changed_fields':sorted({'.'.join(str(x) for x in p) for p in changed})})
# modules[0] 밖의 차이
outside=[d for d in diffs if not (len(d['path'])>=4 and d['path'][:4]==['courses','hire8','modules',0])]
outside_modules=[m for m in module_changes if m['path']!='courses.hire8.modules[0]']

result={
 'generated_at':'2026-12-13',
 'base_ref':'origin/main',
 'base_file_sha256':braw,
 'head_file_sha256':hraw,
 'base_main_commit':subprocess.check_output(['git','-C',ROOT,'rev-parse','origin/main']).decode().strip(),
 'head_commit_at_generation':subprocess.check_output(['git','-C',ROOT,'rev-parse','HEAD']).decode().strip(),
 'head_input':'작업 트리의 data/edu/common.json (rev.4 내용)',
 'head_worktree_dirty_at_generation': True,
 'method':'두 파일을 json.loads로 파싱 → 경로별 재귀 비교 + 최상위/과정/모듈/슬라이드 단위 canonical JSON SHA-256',
 'top_level_keys':sorted(head.keys()),
 'top_level_changes':top_changes,
 'courses':courses,
 'changed_modules':module_changes,
 'changed_modules_outside_target':outside_modules,
 'diff_paths_outside_target_count':len(outside),
 'diff_paths_outside_target_sample':outside[:20],
 'target_module_slides':slides,
 'target_module_changed_slides':[s['slide'] for s in slides if not s['same']],
 'module_count_total': len(bm),
 'unchanged_module_count': len(bm)-len(module_changes),
 'conclusion':{
    'only_target_module_changed': len(outside)==0 and len(outside_modules)==0 and [m['path'] for m in module_changes]==['courses.hire8.modules[0]'],
    'other_courses_identical': all(not c['changed_modules'] for c in courses if c['course']!='hire8'),
    'other_hire8_modules_identical': all(not c['changed_modules'] for c in courses if c['course']=='hire8' and not any(x.startswith('courses.hire8.modules[0]') for x in c['changed_modules'])),
    'top_level_keys_added_or_removed': [t for t in top_changes if t['state']!='changed'],
 },
}
os.makedirs(os.path.dirname(OUT),exist_ok=True)
json.dump(result,open(OUT,'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(json.dumps({k:v for k,v in result.items() if k not in ('target_module_slides','diff_paths_outside_target_sample')},ensure_ascii=False,indent=1))
