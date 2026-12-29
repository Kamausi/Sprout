# Open the built playground in a real browser and run examples in it. Needs `pip install playwright` and its Chromium.
#   python3 tools/check_playground.py
import os
from playwright.sync_api import sync_playwright
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
with sync_playwright() as p:
    b = p.chromium.launch(); g = b.new_page(); errs = []; g.on('pageerror', lambda e: errs.append(str(e)))
    g.goto('file://' + os.path.abspath(os.path.join(root, 'playground/index.html'))); g.wait_for_timeout(2500)
    for f in ('25', '32', '34', '35', '36', '37', '39', '40', '41', '42'):
        got = g.evaluate("""async (src) => { const L = []; try { const r = await window.Sprout.run(src, { official: true, out: (s) => L.push(s) }); L.push(...r.errors.map((e) => e.message)) } catch (e) { L.push(e.message) } return L.join('\\n') }""", open(f'{root}/examples/{f}.spr').read())
        want = open(f'{root}/tests/expected/run/{f}.spr.out').read()
        print(f, 'ok' if got.strip().split('\n')[0] == want.strip().split('\n')[0] else 'DIFFERS: ' + got[:200])
    print('page errors:', errs); b.close()
