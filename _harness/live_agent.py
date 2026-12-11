import json, subprocess, sys
BASE = sys.argv[1] if len(sys.argv) > 1 else 'https://hse-hub-mu.vercel.app'
def ask(q):
    out = subprocess.run(['curl','-s','--max-time','60','-X','POST','-H','Content-Type: application/json',
                          '-d', json.dumps({'question': q}), BASE+'/api/hse-agent'],
                         capture_output=True, text=True).stdout
    try: return json.loads(out)
    except Exception: return {'_raw': out[:300]}
for q in sys.argv[2:]:
    d = ask(q)
    print('\n==', q)
    if d.get('_raw'): print('RAW', d['_raw']); continue
    print('engine', d.get('engine'), '| llm', d.get('llm'))
    print('headline:', d['answer']['headline'][:260])
    md = d['answer'].get('markdown') or ''
    print('markdown[0:600]:', md[:600].replace('\n',' | '))
    print('legal:', [(l['law'], l['article']) for l in d.get('legal',[])])
    print('chem:', [(c['name'], c['cas'], c.get('twa'), c.get('stel')) for c in d.get('chem',[])])
