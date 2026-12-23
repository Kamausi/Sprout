# Put the latest benchmarks/results.json into the README's "How it compares".
import json, os, textwrap
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
d = json.load(open('benchmarks/results.json')); r, meta = d['results'], d['meta']; ms = lambda p, k: r[p][k]['ms']
def against(k):   # that column as a share of C's time, in words
    f, w, s = [], [], []
    for p in r: x = ms(p, k) / ms(p, 'C'); (f if x < 0.95 else w if x <= 1.05 else s).append(f'{p} ({x:.2f}×)')
    return '; '.join(x for x in (f and 'faster on ' + ', '.join(f), w and 'within 5% on ' + ', '.join(w), s and 'slower on ' + ', '.join(s)) if x)
wj = [ms(p, 'Sprout mixed (Wasm)') / ms(p, 'JavaScript (Node)') for p in r]; wp = [ms(p, 'Python') / ms(p, 'Sprout mixed (Wasm)') for p in r]
t = open('README.md').read(); a = t.index('- **Native Sprout against C**'); b = t.index('- **Against 17 more')
lines = lambda t: textwrap.fill(t, 105, subsequent_indent='  ', break_long_words=False, break_on_hyphens=False)
new = '\n'.join([
  lines(f"- **Native Sprout against C**, as a share of C's time, with bounds and overflow checks on: {against('Sprout native')}. "
        "Mandelbrot's lead comes from running eight pixels at once, which the compiler does by itself; C written by hand with vector instructions could do the same."),
  lines(f"- **In the browser or Node**, with nothing to install, typed code runs as WebAssembly: {min(wj):.2f}–{max(wj):.2f}× the time of hand-written JavaScript, "
        f"and {min(wp):.0f}–{max(wp):.0f}× faster than Python. Against C compiled for the machine, with the {meta['node_startup_ms']:.0f} ms Node takes to start counted against Sprout: {against('Sprout mixed (Wasm)')}."),
]) + '\n'
open('README.md', 'w').write(t[:a] + new + t[b:]); print(new)
