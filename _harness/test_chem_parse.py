import re, quickjs, json, sys

def grab(path, names):
    src = open(path, encoding='utf-8').read()
    out = []
    for name in names:
        i = src.find('function ' + name + '(')
        if i < 0:
            raise SystemExit('missing ' + name)
        # brace matching from the first { after the signature
        j = src.find('{', i)
        depth = 0
        k = j
        while k < len(src):
            if src[k] == '{':
                depth += 1
            elif src[k] == '}':
                depth -= 1
                if depth == 0:
                    k += 1
                    break
            k += 1
        out.append(src[i:k])
    return '\n'.join(out)

# --- chem-search server-side splitQuery ---
api = grab('/workspace/tmp/hse-hub-beta-fixes/api/chem-search.js',
           ['cleanItemName', 'parsePctSegment', 'splitQuery'])
# --- chem.js client-side parser ---
cli = grab('/workspace/tmp/hse-hub-beta-fixes/chem.js',
           ['splitSegments', 'cleanName', 'parseSegment'])
# wrap client parser to mimic parseInput over a string
cli += """
function parseInputTest(v) {
  const seen = new Set(); const out = [];
  splitSegments(v).forEach((seg) => {
    parseSegment(seg).forEach((it) => {
      const name = typeof it === 'string' ? it : (it && it.name);
      if (!name) return;
      const k = String(name).toLowerCase().replace(/\\s+/g, '');
      if (seen.has(k)) return;
      seen.add(k); out.push(it);
    });
  });
  return out;
}
"""

cases = [
    '톨루엔 60% 에틸벤젠 40%',
    '톨루엔',
    '과산화수소 35%',
    '톨루엔, 에틸벤젠, 아세톤',
    '톨루엔 60%, 에틸벤젠 40%',
    'methyl ethyl ketone',
    'MEK',
    '1,2-디클로로에탄',
    '톨루엔:60% 에틸벤젠:40%',
    '톨루엔(60%) 에틸벤젠(40%)',
    'sodium hydroxide 50%',
    '108-88-3 60%, 100-41-4 40%',
    '톨루엔 60 에틸벤젠 40',
    '과산화수소',
    '톨루엔 60% 에틸벤젠',
    '염소 10% + 암모니아 5%',
]

ctx = quickjs.Context()
ctx.eval(api)
ctx.eval(cli)
for c in cases:
    a = ctx.eval('JSON.stringify(splitQuery(' + json.dumps(c) + '))')
    b = ctx.eval('JSON.stringify(parseInputTest(' + json.dumps(c) + '))')
    print(c, '\n   server:', a, '\n   client:', b)
print('--- assert equality of item names ---')
bad = 0
for c in cases:
    a = json.loads(ctx.eval('JSON.stringify(splitQuery(' + json.dumps(c) + '))'))
    b = json.loads(ctx.eval('JSON.stringify(parseInputTest(' + json.dumps(c) + '))'))
    na = [(x['name'] if isinstance(x, dict) else x, x.get('pct') if isinstance(x, dict) else None) for x in a]
    nb = [(x['name'] if isinstance(x, dict) else x, x.get('pct') if isinstance(x, dict) else None) for x in b]
    if na != nb:
        bad += 1
        print('DIFF', c, na, nb)
print('diff count', bad)
