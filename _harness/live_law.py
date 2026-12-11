import json, subprocess, sys, time

BASE = sys.argv[1] if len(sys.argv) > 1 else 'https://hse-hub-git-qa-fixes-1211-hse-hub1.vercel.app'

def get(path):
    out = subprocess.run(['curl', '-s', '-L', '--max-time', '40', BASE + path], capture_output=True, text=True).stdout
    try:
        return json.loads(out)
    except Exception:
        return {'_raw': out[:400]}

def law(q, scope='kr'):
    import urllib.parse
    d = get('/api/law-search?q=' + urllib.parse.quote(q) + '&scope=' + scope)
    print('\n== law-search:', q)
    if d.get('_raw'):
        print('RAW', d['_raw']); return
    print('counts', d.get('counts'), 'notes', d.get('notes'), 'errors', d.get('errors'), 'ms', d.get('elapsedMs'))
    for x in (d.get('domestic') or [])[:10]:
        print('   ', x['law'], x['no'], '|', x['title'], '| score', x.get('score'))

for q in ['산업안전보건법 제29조', '중대재해처벌법 제4조', '화학물질관리법 제23조',
          'PSM 공정안전보고서 대상', '화학사고예방관리계획서', '밀폐공간 산소농도']:
    law(q)
    time.sleep(1)
