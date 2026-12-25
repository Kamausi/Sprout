# Puts the latest results into the README: the chart (docs/assets/speed-light.svg and speed-dark.svg) and the
# sentences between `<!-- numbers: ... -->` and `<!-- /numbers -->`.
#   python3 tools/readme_numbers.py          after benchmarks/run.py, kinds/run.py, more/run.py and blood.py
import json, math, os, re
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
load = lambda f: json.load(open('benchmarks/' + f))
main, kinds, more, blood = load('results.json'), load('kinds/results.json')['results'], load('more/results.json')['results'], load('blood.json')

# what a program does, in a few words, since nobody knows what `ssort` is
WHAT = dict(fib='recursion (fib)', sieve='prime numbers', mandelbrot='Mandelbrot', nbody='planets (n-body)', quicksort='quicksort', sort='sorting numbers', words='counting words',
            collatz='Collatz chains', edit='edit distance', flips='flips (fannkuch)', fsort='sorting floats', hash='SHA-256', heap='shortest paths', life='game of life', machine='an interpreter',
            matmul='multiplying matrices', queens='eleven queens', rays='rays and spheres', records='moving records', search='search tree', ssort='sorting texts', table='adding up a table', trees='binary trees',
            base64='base64', bignum='big numbers', blur='blurring a picture', crc='CRC checksums', fft='Fourier transform', floyd='all shortest paths', kmer='pieces of DNA', knap='knapsack',
            lu='solving equations', lz='compression', merge='merge sort', perm='permutations', probe='hash table by hand', sparse='sparse matrices', spectral='spectral norm', sudoku='sudoku', tokens='reading formulas',
            union='joining groups')
all_ = {}
for p, v in main['results'].items(): all_[p] = {'sprout': v['Sprout native']['ms'], 'web': v['Sprout mixed (Wasm)']['ms'], 'c': v['C']['ms'], 'rust': v['Rust']['ms'], 'js': v['JavaScript (Node)']['ms']}
for p, v in kinds.items(): all_[p] = {'sprout': v['Sprout native'], 'web': v['Sprout web'], 'c': v['C'], 'rust': v['Rust'], 'js': v['JavaScript']}
rows = sorted(((WHAT[p], v['c'] / v['sprout'], v['c'] / v['rust']) for p, v in all_.items()), key=lambda r: -r[1])
times = lambda x: f'{x:.0f}×' if x >= 9.95 else f'{x:.1f}×'

# ---- the chart: how many times as fast as C. The scale doubles with every step, so twice as fast and half as fast are equally far from C ----
W, ROW, BAR, TOP, LEFT = 400, 18, 10, 88, 127      # narrow, so that it can be read on a phone
best, least = max(max(a, b) for _, a, b in rows), min(min(a, b) for _, a, b in rows); SPAN = max(3.3, math.log2(best) + 0.05); H = TOP + ROW * len(rows) + 30
low = min(0, math.log2(least)) / SPAN; ZERO = max(161, math.ceil((LEFT + 12 - (W - 46) * low) / (1 - low)))      # where C's line stands: far enough to the right for the slowest one
STEP = (W - 46 - ZERO) / SPAN; X = lambda r: ZERO + STEP * math.log2(r)
assert X(least) > LEFT + 6 and STEP > 36, 'something is so slow that its bar runs into the names'
about = lambda s: sum(4 if c in 'fijlrt ()-' else 11 if c in 'mwMW' else 9 if c.isupper() else 7.2 for c in s)      # how wide a name is, nearly
assert all(about(r[0]) < LEFT - 3 for r in rows), 'a name is too long for the chart: ' + max((r[0] for r in rows), key=about)
def chart(ink, dim, grid, green, gray, ground):
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="How many times as fast as C native Sprout is, on {len(rows)} programs">',
         f'<style>text{{font:13px system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;fill:{ink}}}.d{{fill:{dim};font-size:12px}}.v{{font-variant-numeric:tabular-nums;font-weight:600}}</style>',
         f'<text x="0" y="15" style="font-size:15px;font-weight:600">How many times as fast as C?</text>',
         f'<text class="d" x="0" y="34">Native programs. A bar to the right of the line is faster than C.</text>',
         f'<rect x="0" y="48" width="18" height="{BAR}" rx="2" fill="{green}"/><text class="d" x="24" y="58">Sprout</text>',
         f'<circle cx="84" cy="53.5" r="4" fill="{gray}"/><text class="d" x="94" y="58">Rust</text>']
    end = TOP + ROW * len(rows)
    for r in (2, 4, 8): o += [f'<line x1="{X(r):.1f}" x2="{X(r):.1f}" y1="{TOP - 4}" y2="{end}" stroke="{grid}"/>'] + [f'<text class="d" x="{X(r):.1f}" y="{y}" text-anchor="middle">{r}×</text>' for y in (TOP - 10, end + 16)]
    for i, (name, s, rust) in enumerate(rows):
        y, x = TOP + ROW * i + (ROW - BAR) / 2, X(s); w = abs(x - ZERO); k = min(4, w); d = 1 if x > ZERO else -1
        o.append(f'<text x="{LEFT}" y="{y + BAR - 1.5:.1f}" text-anchor="end">{name}</text>')
        o.append(f'<path fill="{green}" d="M{ZERO} {y:.1f}H{x - d * k:.1f}q{d * k:.1f} 0 {d * k:.1f} {k:.1f}V{y + BAR - k:.1f}q0 {k:.1f} {-d * k:.1f} {k:.1f}H{ZERO}z"/>')
        o.append(f'<circle cx="{X(rust):.1f}" cy="{y + BAR / 2:.1f}" r="5" fill="{gray}" stroke="{ground}" stroke-width="2"/>')
        o.append(f'<text class="v" x="{W - 4}" y="{y + BAR - 1.5:.1f}" text-anchor="end">{times(s)}</text>')
    o += [f'<line x1="{ZERO}" x2="{ZERO}" y1="{TOP - 4}" y2="{end}" stroke="{dim}" stroke-width="1.5" stroke-dasharray="6 4"/>'] + [f'<text class="d" x="{ZERO}" y="{y}" text-anchor="middle">C, 1×</text>' for y in (TOP - 10, end + 16)]
    return '\n'.join(o + ['</svg>']) + '\n'
for f, c in (('light', ('#191919', '#666666', '#e7e7e7', '#008a17', '#8a8a8a', '#ffffff')), ('dark', ('#efefef', '#9c9c9c', '#303030', '#0aac23', '#a8a8a8', '#0d1117'))):
    open(f'docs/assets/speed-{f}.svg', 'w').write(chart(*c))

# ---- the sentences ----
def share(of, to):       # the programs on which one is faster than the other, about as fast (within 5%), and slower
    a, e, b = [], [], []
    for p, v in all_.items(): x = v[of] / v[to]; (a if x < 0.95 else e if x <= 1.05 else b).append((x, p))
    return a, e, sorted(b, reverse=True)
def listed(l): return l[0] if len(l) == 1 else ', '.join(l[:-1]) + ' and ' + l[-1]
for v in all_.values(): v['best'] = min(v['c'], v['rust'])
n = len(all_); c, r, b, j = share('sprout', 'c'), share('sprout', 'rust'), share('sprout', 'best'), share('web', 'js')
SMALL = 'no one two three four five six seven eight nine'.split(); word = lambda k: SMALL[k] if k < 10 else str(k)
level = lambda s: f' and about level on {word(len(s[1]))}' if s[1] else ''
speeds = [v['js'] / v['web'] for v in all_.values()]
others = [k for k in main['results']['fib'] if not k.startswith('Sprout')]; langs = {'JavaScript' if k.startswith('JavaScript') else k for k in others} | {('Lua' if k == 'LuaJIT' else k) for k in more}
fastest = [p for p, v in main['results'].items() if v['Sprout native']['ms'] < min([v[k]['ms'] for k in others] + [m[p]['ms'] for m in more.values() if p in m and m[p].get('ms') is not None])]
def ahead(kind, one): return [p for p, v in blood[kind].items() if one(v['sprout']) < one(v['blood'])]
nat, web = ahead('native', lambda x: x), ahead('web', lambda x: x['best']); seven = len(main['results'])
long = [f'{WHAT[p]} ({x:.1f}×)' if i else f'{WHAT[p]} (it takes {x:.1f} times as long)' for i, (x, p) in enumerate(b[2])]; more_behind = len(long) > 6; many = len(long); long = long[:4] if more_behind else long      # (all of them, or the worst)
# (one line each: broken lines could begin with a number and a dot, which Markdown takes for a list)
speed = '\n'.join([
    f"- **Native Sprout is faster than C on {len(c[0])} of {n} programs**{level(c)}, and faster than Rust on {len(r[0])}{level(r)}. It checks every place in a list and every sum on the way, which C doesn't.",
    *([f"- **It's still behind** the faster of the two on " + (f'{many}, most of all on ' if more_behind else '') + f"{listed(long)}. That's what gets worked on next."] if long else []),
    f"- **In a browser or Node**, with nothing installed, the same programs are faster than hand-written JavaScript on {len(j[0])} of {n}{level(j)}, up to {max(speeds):.0f} times as fast." + (f" Behind on {listed([f'{WHAT[p]} ({x:.1f}×)' for x, p in j[2]])}." if j[2] else ''),
    f"- **Among {len(langs) + 1} languages** timed on the {word(seven)} main programs, C++, Go, Java, C#, Swift, Julia, JavaScript and Python among them, native Sprout is the fastest on "
        + ('all of them.' if len(fastest) == seven else f'{word(len(fastest))}.')
        + (" It's ahead of Blood, a new language with the same aims, on all of them too, natively and on the web." if len(nat) == len(web) == seven else f" Against Blood, a new language with the same aims, it's ahead on {word(len(nat))} natively and on {word(len(web))} on the web."),
])
alt = f"How many times as fast as C native Sprout is on {n} programs: from {times(rows[0][1])} ({rows[0][0]}) to {times(rows[-1][1])} ({rows[-1][0]})"
picture = f'''<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/speed-dark.svg">
    <img src="docs/assets/speed-light.svg" alt="{alt}" width="500">
  </picture>
</p>'''
t = open('README.md').read()
for what, text in (('chart', picture), ('speed', speed)):
    t, k = re.subn(rf'(<!-- numbers: {what} -->\n).*?(<!-- /numbers -->)', lambda m: m[1] + text + '\n' + m[2], t, flags=re.S)
    assert k == 1, f'README.md has no place for the {what}'
open('README.md', 'w').write(t); print(speed); print(alt)
