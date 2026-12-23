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
kinds = json.load(open('benchmarks/kinds/results.json'))['results']; ahead, even, behind = [], [], []
for p, v in kinds.items(): x = v['Sprout native'] / min(v['C'], v['Rust']); (ahead if x < 0.95 else even if x <= 1.05 else behind).append(p if x <= 1.05 else f'{p} ({x:.1f}×)')
more = lines(f"- **On {len(kinds)} other kinds of programs**, written to look for places where Sprout is behind, native Sprout is ahead of both C and Rust on {len(ahead)} "
  f"({', '.join(ahead)})" + (f", even with the faster one on {', '.join(even)}" if even else '') + (f", and takes longer on {', '.join(behind)}" if behind else '') + '. That list is what gets worked on next.') + '\n'
c = t.index('- **Bugs:**'); d = min(i for i in (t.find('- These are seven small programs'), t.find('- **On %d other kinds' % len(kinds))) if i >= 0)
open('README.md', 'w').write(t[:a] + new + t[b:d] + more + t[c:]); print(new + more)
