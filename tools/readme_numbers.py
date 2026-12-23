# Put the latest benchmarks/results.json into the README's "How it compares".
import json, os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
r = json.load(open('benchmarks/results.json'))['results']; ms = lambda p, k: r[p][k]['ms']
f, w, s = [], [], []
for p in r:
    x = ms(p, 'Sprout native') / ms(p, 'C'); (f if x < 0.95 else w if x <= 1.05 else s).append(f'{p} ({x:.2f}×)')
wj = [ms(p, 'Sprout mixed (Wasm)') / ms(p, 'JavaScript (Node)') for p in r]; wp = [ms(p, 'Python') / ms(p, 'Sprout mixed (Wasm)') for p in r]
t = open('README.md').read(); a = t.index('- **Native Sprout against C**'); b = t.index('- **Against 17 more')
parts = [x for x in (f and 'faster on\n  ' + ', '.join(f), w and 'within 5% on ' + ', '.join(w), s and 'slower on ' + ', '.join(s)) if x]
new = f"""- **Native Sprout against C**, as a share of C's time, with bounds and overflow checks on: {'; '.join(parts)}.
  Mandelbrot's lead comes from running eight pixels at once, which the compiler does by itself;
  C written by hand with vector instructions could do the same.
- **In the browser or Node**, with nothing to install, typed code runs as WebAssembly:
  {min(wj):.2f}–{max(wj):.2f}× the time of hand-written JavaScript, and {min(wp):.0f}–{max(wp):.0f}× faster than Python.
"""
open('README.md', 'w').write(t[:a] + new + t[b:]); print(new)
