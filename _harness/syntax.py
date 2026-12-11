import sys, quickjs

def check(path):
    src = open(path, encoding='utf-8').read()
    ctx = quickjs.Context()
    wrapped = '(function(){\n' + src + '\n})'
    try:
        ctx.eval(wrapped)
        return True, ''
    except Exception as e:
        return False, str(e)[:600]

for p in sys.argv[1:]:
    ok, err = check(p)
    print(('OK   ' if ok else 'FAIL ') + p)
    if not ok:
        print('   ', err)
