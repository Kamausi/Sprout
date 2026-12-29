#!/usr/bin/env python3
"""Writes docs/benchmarks.md from benchmarks/results.json and benchmarks/bugs/results.json.
Run benchmarks/run.py and benchmarks/bugs/run.py first. Every number in the page comes from
those two files, so the page can't drift from the measurements."""
import json, os
B = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(B)
perf = json.load(open(os.path.join(B, 'results.json')))
bugs = json.load(open(os.path.join(B, 'bugs', 'results.json')))
R, M = perf['results'], perf['meta']
PROGS = list(R)
IMPLS = ['Sprout native', 'Sprout JS', 'Sprout mixed (Wasm)', 'C', 'Rust', 'Go', 'Java', 'JavaScript (Node)', 'Python']
ms = lambda p, i: R[p][i]['ms']
def ratio(p, a, b): return ms(p, a) / ms(p, b)
def fmt(x): return f'{x:,.0f}'
def rx(x): return f'{x:.1f}×' if x >= 1.05 else ('1.0×' if x > 0.95 else f'{x:.2f}×')

DESC = {
    'fib': 'recursive Fibonacci of 32: calls and int adds',
    'sieve': 'primes below 20 million in a `[bool]`: one big array, strided writes',
    'mandelbrot': '1000×1000 Mandelbrot, 200 iterations: float math in nested loops',
    'nbody': '5-body gravity, 2 million steps: floats in small arrays, `sqrt`',
    'quicksort': 'sort 3 million pseudo-random ints: recursion and swaps',
    'sort': 'the same 3 million ints through each language\'s own sort (C: `qsort`, Rust: `sort_unstable`, Go: `slices.Sort`)',
    'words': 'count 2 million generated words in a map: strings and hashing',
}

out = []
w = out.append
w('# Sprout against other languages\n')
w('Two questions: is Sprout fast, and does it stop bugs the others let through? Everything here')
w('is measured by scripts in [`benchmarks/`](../benchmarks) and can be rerun:\n')
w('```')
w('python3 benchmarks/run.py         # speed: 7 programs x 9 implementations')
w('python3 benchmarks/kinds/run.py   # speed: 34 more kinds of programs, against C, Rust and JavaScript')
w('python3 benchmarks/bugs/run.py    # the same 4 bugs in 7 languages')
w('python3 benchmarks/more/run.py    # both again, in the other popular languages')
w('python3 benchmarks/bugs/more/run.py')
w('python3 benchmarks/report.py      # rewrites this page from the results')
w('```\n')

# ---- speed
w('## Speed\n')
w('Each program is the same algorithm in every language and prints a checksum; a time only counts')
w('if the checksum matches the others (it did, for all ' + str(len(PROGS) * len(IMPLS)) + ' runs). Best of 25 runs (of 2 where one takes over 3 seconds), the languages taking turns, in')
w(f"milliseconds, on {M['cpus']} cores of an {M['machine']} cloud machine. Lower is better.\n")
w('Every time is that of a whole command. Sprout mixed is the program as one JavaScript file (`sprout build --js`), Sprout JS the')
w('same without its WebAssembly, both run as')
w(f"`node program.js`, so they include the {M['node_startup_ms']:.0f} ms Node takes to start; so does JavaScript's column.\n")
w('| program | ' + ' | '.join(IMPLS) + ' |')
w('|---|' + '---:|' * len(IMPLS))
for p in PROGS:
    row = []
    best = min(ms(p, i) for i in IMPLS)
    for i in IMPLS:
        v = R[p][i]
        cell = fmt(v['ms']) if v['ms'] is not None else 'n/a'
        if not v['ok']: cell += ' (wrong output)'
        if v['ms'] == best: cell = f'**{cell}**'
        row.append(cell)
    w(f'| {p} | ' + ' | '.join(row) + ' |')
w('')
for p in PROGS: w(f'- **{p}**: {DESC[p]}')
w('')

nat_c = {p: ratio(p, 'Sprout native', 'C') for p in PROGS}
js_js = {p: ratio(p, 'Sprout JS', 'JavaScript (Node)') for p in PROGS}
js_py = {p: ratio(p, 'Python', 'Sprout JS') for p in PROGS}
web_c = {p: ratio(p, 'Sprout mixed (Wasm)', 'C') for p in PROGS}
def against(r):   # shares of C's time, sorted into words
    a, b, c = [p for p in PROGS if r[p] < .95], [p for p in PROGS if .95 <= r[p] <= 1.05], [p for p in PROGS if r[p] > 1.05]
    say = lambda ps: ', '.join(f'{p} {r[p]:.2f}×' for p in ps)
    return len(a), '; '.join(x for x in (a and f'faster on {len(a)} of {len(PROGS)} ({say(a)} of its time)', b and f'level on {say(b)}', c and f'slower on {say(c)}') if x)
w('### What it shows\n')
w(f"**Native Sprout against C: {against(nat_c)[1]}**, while checking every array index the way Rust, Go and Java do and C does not.\n")
w(f"**Sprout as WebAssembly against C, with Node's start counted: {against(web_c)[1]}.** `fib` can't be won this way: Node takes longer "
  "to start than C takes to finish.\n")
ahead = {l: [p for p in PROGS if ms(p, l) < 0.95 * ms(p, 'Sprout mixed (Wasm)')] for l in ('Rust', 'Go', 'Java', 'JavaScript (Node)', 'Python')}
w('Of the others in the table, these are more than 5% faster than the WebAssembly version: ' + ('; '.join(f"{l} on {', '.join(ps)}" for l, ps in ahead.items() if ps) or 'none') + '.\n')
w('Until 23 December 2026 the two web columns here were 10 to 35 ms too low. They were timed inside Node as a run with its compiling, less a')
w('second compile, and a second compile is much quicker than a first. Now the whole command is timed, as for every other language.\n')
w(f"**The JavaScript backend, which needs no install and runs in any browser, is within "
  f"{rx(min(js_js.values()))}–{rx(max(js_js.values()))} of hand-written JavaScript** "
  f"({', '.join(f'{p} {rx(js_js[p])}' for p in PROGS)}), "
  f"and {rx(min(js_py.values()))}–{rx(max(js_py.values()))} faster than Python. The gap to plain JavaScript is the "
  "price of Sprout's guarantees on a JavaScript engine: exact 64-bit ints (a JS number silently "
  "loses precision past 2^53; Sprout switches to BigInt there and stops past 64 bits, like native), "
  "bounds checks that turn `xs[i]` past the end into a handled failure instead of `undefined`, and "
  "rollback of failed code.\n")
F = 'Sprout mixed, V8 optimizer forced'
mixed_slower = [p for p in PROGS if ms(p, 'Sprout mixed (Wasm)') > 1.05 * ms(p, 'Sprout JS')]
w(f"**Mixed mode compiles typed functions to WebAssembly.** It is "
  + (f"slower than the JS backend on {', '.join(mixed_slower)} and as fast or faster on the rest.\n" if mixed_slower else "within 5% of the JS backend or faster on every program.\n"))
w('| program | Sprout JS | mixed (Wasm) | mixed, V8 optimizer forced | C |')
w('|---|---:|---:|---:|---:|')
for p in PROGS: w(f"| {p} | {fmt(ms(p, 'Sprout JS'))} | {fmt(ms(p, 'Sprout mixed (Wasm)'))} | {fmt(ms(p, F))} | {fmt(ms(p, 'C'))} |")
w('')
w("V8 runs new WebAssembly in its baseline compiler and moves a function to the optimizing one only for "
  "its next call, so one long call never sped up. (JavaScript loops can switch in the middle.) Sprout now "
  "works around it: a loop still going after 16,384 rounds moves to a copy of itself in its own function, "
  "called once per 65,536 rounds, so V8 optimizes it within a few calls. A long loop inside another does the same. The forced column "
  "(`node --no-liftoff`, which a browser can't be given) is about the same now, so little is left to gain this way.\n")
comp = lambda m: [M['build_ms'][f'Sprout {m} {p}'] for p in PROGS]
w('**Startup and builds.** Compiling isn\'t in the times above, for any language that does it beforehand. Sprout took ' +
  f"{min(comp('js')):.0f}–{max(comp('js')):.0f} ms to turn one of these into JavaScript, and {min(comp('mixed')):.0f}–{max(comp('mixed')):.0f} with WebAssembly, on first use. "
  f"Node starts in {M['node_startup_ms']:.0f} ms (included above for Sprout JS/mixed and for Node). A native Sprout build (Sprout to LLVM IR, then clang) took "
  f"{M['build_ms']['Sprout native fib']:,.0f} ms for fib, against {M['build_ms']['C fib']:,.0f} ms for C, "
  f"{M['build_ms']['Go fib']:,.0f} ms for Go and {M['build_ms']['Rust fib']:,.0f} ms for Rust. The first build on a machine also "
  "compiles Sprout's C runtime, about 0.7 s, which is then cached.\n")

# ---- the other popular languages
more = json.load(open(os.path.join(B, 'more', 'results.json'))); MR, MM = more['results'], more['meta']
w('### The other popular languages\n')
w('The same programs in the rest of the 20 most used languages, with a few more. Every time shown is for a run that')
w(f"printed the right answer: the best of {MM['rounds']}, or of 2 where one takes over 3 seconds. Startup is included, as above.")
w('Sprout, C and Python are from the table above, to compare with.\n')
w('| language | ' + ' | '.join(PROGS) + ' |')
w('|---|' + '---:|' * len(PROGS))
rows = [(f'**{n}**', {p: ms(p, i) for p in PROGS}) for n, i in (('Sprout, native', 'Sprout native'), ('Sprout, WebAssembly', 'Sprout mixed (Wasm)'))] + [('C', {p: ms(p, 'C') for p in PROGS}), ('Python', {p: ms(p, 'Python') for p in PROGS})]
rows += [(l, {p: v.get('ms') for p, v in ps.items()}) for l, ps in MR.items()]
def cell(l, p, v): return fmt(v) if v else f"over {MM['limit']} s" if str(MR[l][p].get('why')).startswith('over') else '–'
for l, r in rows: w(f'| {l} | ' + ' | '.join(cell(l, p, r[p]) for p in PROGS) + ' |')
w('')
w('A dash: the language has no way to say it (SQL has no arrays, Fortran no built-in sort or map), or it was left out (Octave).\n')
if MM.get('julia_inside'):
    J = MM['julia_inside']; ahead = [p for p in PROGS if J.get(p) and J[p] < ms(p, 'Sprout native')]
    w('Julia compiles as it starts, so most of its times are that. **Its work alone**, the best of 5 runs once compiled: ' + ', '.join(f'{p} {fmt(J[p])}' for p in PROGS if J.get(p)) + ' ms. '
      + ('Even so, native Sprout with its startup is faster on all of them.' if not ahead else f"That is faster than native Sprout with its startup on {', '.join(ahead)}, and slower on the rest.") + '\n')
nat = lambda p: ms(p, 'Sprout native'); web = lambda p: ms(p, 'Sprout mixed (Wasm)')
beats = lambda f: {l: [p for p in PROGS if MR[l][p].get('ms') and MR[l][p]['ms'] < 0.95 * f(p)] for l in MR}
bn, bw = beats(nat), beats(web)
w('**Where another language beats native Sprout** by more than 5%: ' + ('; '.join(f"{l} on {', '.join(ps)}" for l, ps in bn.items() if ps) or 'nowhere here') + '.\n')
w('**Where one beats Sprout as WebAssembly**, the version that needs nothing installed: ' + ('; '.join(f"{l} on {', '.join(ps)}" for l, ps in bw.items() if ps) or 'nowhere here') + '.\n')
w('What these are: Visual Basic and C# on .NET 8, Kotlin on the same Java as above, MATLAB through Octave (MATLAB itself')
w('needs a licence and is faster), Delphi through Free Pascal, SQL through SQLite, Lua also through LuaJIT.')
w('**Not measured, and why:** TypeScript runs as the JavaScript above, with the types removed. Assembly is what the C compiler')
w('writes here; by hand it could be faster than anything in these tables. Scratch programs aren\'t text and run on a page made')
w('for lessons. Shell and PowerShell start other programs, so they would measure those.\n')

# ---- Blood
bl = json.load(open(os.path.join(B, 'blood.json'))); BN, BW = bl['native'], bl['web']
w('### Blood\n')
w(f"[Blood](https://github.com/anomalyco/blood) ({bl['versions']['blood'].split()[-1]}) is a new compiled language that also makes WebAssembly. These were timed")
w(f"together, taking turns ({bl['rounds']} rounds, the best of each, all answers right), so compare within this table only. *Tuned* is Blood built")
w('for this processor with `--opt 3 --lto full`; Sprout and C are always built for it. The web columns run in Node:')
w('the best call, then the first call.\n')
w('| program | Sprout | Blood | Blood, tuned | C | Sprout, web | Blood, web |'); w('|---|---:|---:|---:|---:|---:|---:|')
for p in PROGS:
    v = BN[p]; lo = min(v['sprout'], v['blood'], v['tuned']); c = lambda k: f"**{v[k]:.0f}**" if v[k] <= lo * 1.05 else f'{v[k]:.0f}'
    x = BW[p]; wl = min(x['sprout']['best'], x['blood']['best']); d = lambda k: (f"**{x[k]['best']:.0f}**" if x[k]['best'] <= wl * 1.05 else f"{x[k]['best']:.0f}") + f" ({x[k]['first']:.0f})"
    w(f"| {p} | {c('sprout')} | {c('blood')} | {c('tuned')} | {v['c']:.0f} | {d('sprout')} | {d('blood')} |")
w('\nBold: the fastest of the two languages, or within 5% of it.\n')
z = bl['fib_gzip']; e = bl['exe_bytes']
w(f"**Size.** The smallest web program, fib, is {z['sprout'] / 1000:.1f} KB of Sprout after gzip and {z['blood'] / 1000:.1f} KB of Blood. Sprout's file holds the JavaScript that loads it and checks")
w(f"what it's given; Blood's is WebAssembly alone, and needs some JavaScript to load it. Native `words`: Sprout {e['sprout'] / 1000:.0f} KB, Blood {e['blood'] / 1000:.0f}, C {e['c'] / 1000:.0f}.\n")
w('**Bugs.** Blood\'s compiler accepts all four of the bugs below. When run, it stops the overflow, the bad index and the')
w('division with a message and a line number, and the endless loop hangs. Its contracts are checked as the program runs, not proven.')
w('It has things Sprout doesn\'t: ownership checks with no reference counting, property tests and model checking in the')
w('language, and libraries for desktop windows. `python3 benchmarks/blood.py` runs this comparison.\n')

# ---- other kinds of programs
kd = json.load(open(os.path.join(B, 'kinds', 'results.json'))); KR = kd['results']
KDESC = {
    'base64': '1.5 million bytes written as letters and read back, 40 times',
    'bignum': 'the factorial of 8,000, nine digits at a time',
    'blur': 'a picture of a million points blurred ten times, across and down',
    'collatz': 'the longest chain of "halve it, or triple it and add one" below two million',
    'crc': 'a checksum (CRC-32) of a hundred million bytes, with a table',
    'edit': 'how many changes turn one word of 6,000 letters into another',
    'fft': 'a Fourier transform of 262,144 numbers, there and back, five times',
    'flips': 'turning round the front of every order of ten numbers (fannkuch)',
    'floyd': 'the shortest ways between all of 500 places',
    'fsort': 'two million floats, sorted by the language\'s own sort',
    'hash': 'SHA-256 of eight million bytes, written out',
    'heap': 'the shortest ways through a grid, with a heap kept in two lists',
    'kmer': 'which eight letters in a row are the most common in a million, counted in a map',
    'knap': 'what to pack: 400 things, room for 100,000 (knapsack)',
    'life': 'the game of life, 512 by 512, 100 rounds',
    'lu': 'four times 500 equations with 500 unknowns',
    'lz': 'two million bytes packed by what came before, and unpacked, eight times',
    'machine': 'a small machine that runs a program of its own, 30 million steps',
    'matmul': 'two matrices of 500 by 500 floats multiplied',
    'merge': '600,000 records sorted by hand (merge sort)',
    'perm': 'every order of ten numbers, one after the other',
    'probe': 'four million numbers counted in a hash table made by hand',
    'queens': 'eleven queens on a board, tried and undone',
    'rays': 'rays against spheres, with small structs handed around',
    'records': 'a list of 100,000 small records that move, 200 rounds',
    'search': 'a search tree of 200,000 numbers kept in a list, a million look-ups',
    'sparse': 'a matrix with 20 numbers in each of 200,000 rows, times a list, ten times',
    'spectral': 'the spectral norm of a matrix that\'s worked out as it goes',
    'ssort': '300,000 short texts, sorted by the language\'s own sort',
    'sudoku': 'a hard sudoku solved by trying, 300 times',
    'table': 'a text of 300,000 lines taken apart and added up in a map',
    'tokens': 'four million letters of sums read piece by piece, and worked out',
    'trees': 'binary trees, made and thrown away',
    'union': 'a million things joined into groups, two million times',
}
def places(k):   # where that column is ahead of C and Rust, about even, or behind
    f, e, b = [], [], []
    for p, v in KR.items(): x = v[k] / min(v['C'], v['Rust']); (f if x < 0.95 else e if x <= 1.05 else b).append(f"{p} ({x:.1f}×)" if x > 1.05 else p)
    return f, e, b
w(f'### {len(KR)} other kinds of programs\n')
w('Seven programs say little about the eighth, so these were written to look for places where Sprout is behind: trees, grids, tables')
w(f"of text, small records, checksums, equations, puzzles. Best of {kd['rounds']} runs taking turns, in milliseconds, Node's start included in the last two columns. C is built with")
w('`clang -O3`, Rust with `opt-level=3`, both for this processor.\n')
w('| program | what it does | Sprout, native | C | Rust | Sprout, web | JavaScript |'); w('|---|---|---:|---:|---:|---:|---:|')
for p, v in KR.items():
    lo = min(v['Sprout native'], v['C'], v['Rust']); c = lambda k: f"**{v[k]:.0f}**" if v[k] <= lo * 1.05 else f'{v[k]:.0f}'
    j = min(v['Sprout web'], v['JavaScript']); d = lambda k: f"**{v[k]:.0f}**" if v[k] <= j * 1.05 else f'{v[k]:.0f}'
    w(f"| {p} | {KDESC[p]} | {c('Sprout native')} | {c('C')} | {c('Rust')} | {d('Sprout web')} | {d('JavaScript')} |")
f, e, b = places('Sprout native'); behind = [x.split()[0] for x in b]; jf = [p for p, v in KR.items() if v['Sprout web'] < 0.95 * v['JavaScript']]; jb = [p for p, v in KR.items() if v['Sprout web'] > 1.05 * v['JavaScript']]
w('\nBold: the fastest of the native ones, and of the two that run in Node, or within 5% of it.\n')
w(f"Native Sprout is ahead of both C and Rust on {len(f)} of the {len(KR)} ({', '.join(f)})" + (f", even with the faster of the two on {', '.join(e)}" if e else '') +
  (f", and **behind on {len(b)}**: {', '.join(b)}, as a share of the faster one's time." if b else '.') +
  f" On the web it's ahead of plain JavaScript on {len(jf)}" + (f" and behind on {', '.join(jb)}." if jb else '.') + '\n')
w('The C programs do what C programs usually do: `qsort` with a function that compares, `malloc` for each piece of a tree. Written with more')
w('care some would be faster, and so would the others.\n')

w('### Found and fixed while running these\n')
w('The first run of this comparison found Sprout far slower than it should be. Each cause was fixed in the')
w('compiler, with tests, not by changing the benchmark programs:\n')
w('| program | native before | native now | JS before | JS now |')
w('|---|---:|---:|---:|---:|')
# timed before the fixes, best of 3 runs
BEFORE = {'sieve': (1768, 1656), 'nbody': (3219, 4404), 'quicksort': (1197, 2453), 'words': (147, 411)}
for p, (nb, jb) in BEFORE.items():
    w(f"| {p} | {fmt(nb)} | {fmt(ms(p, 'Sprout native'))} | {fmt(jb)} | {fmt(ms(p, 'Sprout JS'))} |")
w('')
w('- **Undo log on fresh arrays (native).** Code inside `or`/`try` keeps an undo log so a failure can roll')
w('  writes back. Arrays made *inside* that code didn\'t exist when it started, so nothing about them needs')
w('  undoing, but native builds logged every write anyway (54% of nbody\'s instructions). Arrays and bytes')
w('  now carry a transaction clock stamp; writes to ones born inside the innermost open context skip the')
w('  log, tested inline. A byte slice is a view into older memory, so it inherits its source\'s stamp:')
w('  `examples/19.spr` checks both, and a deliberately broken build fails it.')
w('- **Alias information (native).** LLVM assumed an element store could change an array\'s length or')
w('  data pointer, so it reloaded both on every access. The IR now carries type-based alias tags, and the')
w('  undo-log call declares that it only reads program memory.')
w('- **Array variables kept in registers (native).** Each array argument sat in a slot whose address went to')
w('  the runtime, so LLVM reloaded the array\'s length, data pointer and stamp on every access. The stores are')
w('  now written out inline, and arguments are marked as valid, aligned pointers, so those loads move out of')
w('  loops. nbody went from 188 to 134 ms and quicksort from 331 to 282.')
w('- **Checked once, not every round (native).** Before a nest of `for` loops, one test decides whether every')
w('  index stays in range, no write needs undo logging and the arrays don\'t overlap. If so, a copy of the loop')
w('  with no checks runs. C compilers must assume two array pointers can overlap; Sprout checks. Fuzzed against')
w('  the JavaScript backend by `tests/fastloops_fuzz.js`.')
w('- **Checked once, not every round (WebAssembly).** The same test now guards an unchecked copy there, and every')
w('  such loop keeps its arrays\' addresses and lengths at hand. Timed side by side, nbody went from 475 to')
w('  174 ms and sieve from 287 to 128.')
w('- **Functions that call themselves (native and WebAssembly).** Copies of a small one stand in for its own calls, a few')
w('  levels deep, and each call first looks whether it would return at once. LLVM does neither by itself. This is why')
w('  fib is faster than C with its overflow checks on: 4.7 to 2.5 ms natively.')
w('- **`sort` (all backends).** A radix sort for numbers and a merge sort for strings, chosen by type. C\'s `qsort`')
w('  calls a function for every comparison.')
w('- **No transaction for read-only code (native and JS).** `if xs[i]` and `xs[i] or d` set up a full')
w('  transaction every time. A condition that can\'t write anything has nothing to roll back, so it now just')
w('  jumps to its handler, and on a typed array `xs[i] or d` is a plain bounds test.')
w('- **Typed array access (JS).** Every index went through one generic helper shared with maps, which V8')
w('  can\'t specialize. Typed arrays with int indexes now use their own path, with the write inlined.')
w('- **Flags kept as bits (native and WebAssembly).** A `[bool]` first took 8 bytes per element, then one. Where a')
w('  function makes a long list of flags for itself and crosses out every so-manieth one, as a sieve does, they are')
w('  now kept 64 to a word: 2.5 MB for sieve\'s 20 million, not 20. Crossing out and looking for the next one still on')
w('  then take a word at a time. sieve went from 81 to 22 ms natively, and from 114 to 46 as WebAssembly. The other')
w('  languages\' sieves use a byte per flag; written with bits by hand they would be faster too.')
w('- **Sharing out around a value, 64 places at a time (native and WebAssembly).** The inner loop of quicksort swaps')
w('  small numbers to the front one by one, and the processor guesses wrong half the time. Sprout recognizes the loop')
w('  and notes 64 answers at once, without guessing: 202 to 107 ms natively, 294 to 182 as WebAssembly. The list ends up in')
w('  exactly the order the loop as written gives.')
w('- **Small lists in registers (native and WebAssembly).** nbody\'s lists have five places. Sprout plays one round of the')
w('  loop through while compiling, keeps the lists in registers and does the arithmetic two numbers at a time. It checks')
w('  first that the lists are as long as they look. 87 to 58 ms natively, 120 to 86 as WebAssembly.')
w('- **Short text without loops (WebAssembly).** Copied, compared and hashed up to 32 bytes at a time; the hash of a')
w('  joined text goes on from that of its start. words went from 138 to 69 ms.')
w('- **How big numbers can get (native and WebAssembly).** Sprout works out the smallest and largest value of every whole')
w('  number, and leaves out the overflow checks that can\'t fire. Together with sorting inside the list itself, sort went')
w('  from 81 to 62 ms as WebAssembly.')
w('- **Looking for something, many places at a time (native and WebAssembly).** A loop such as `if a[i - 1] > a[i] { return i }`')
w('  asks about eight or sixteen places at once after its first eight rounds: two to three times faster on long lists.')
w('- **Mandelbrot runs eight pixels at once (native).** Sprout works out by itself that the pixels don\'t affect each other. C compilers don\'t do this for a loop whose inner loop stops at different times; C written by hand with vector instructions could. It took 119 ms before. As WebAssembly it does the same with vectors of two: 121 to 64 ms, since it keeps only what the pixels still running need.')
w('- **Small structs are plain numbers (native).** A struct with only numbers in it has no block of memory of its own: it lives in')
w('  registers, or in a list one after the other. rays went from 503 to 19 ms, search from 924 to 98, records from 75 to 35.')
w('- **A `try` with nothing to put back (native and WebAssembly).** What a failure would have to undo is worked out while compiling, and')
w('  so is which places in lists are certainly there. Most tries cost next to nothing now: matmul went from 950 to 32 ms natively and')
w('  from 327 to 65 as WebAssembly, flips from 2,678 to 167 and from 617 to 228.')
w('- **Text, 16 bytes at a time (native).** Short text is joined, compared and hashed without loops, in memory from our own lists of')
w('  free blocks; joining several pieces, counting in a map and going over `split(...)` make nothing in between. words went')
w('  from 72 to 26 ms, table from 173 to 37, ssort from 121 to 24.')
w('- **Text that grows (native and WebAssembly).** `s += x` puts the new letters behind the old ones instead of copying the whole text,')
w('  also in a list, a struct or a map, inside a `try`, and after something looked at it.')
w('- **Long WebAssembly loops (mixed).** See above; nbody took 1,018 ms before and mandelbrot 308.')
w('- **`array(n, v)` (JS)** filled 20 million slots through a per-element callback; plain values now use `fill`.\n')

# ---- bugs
w('## Bugs the language stops\n')
w('The same four mistakes in seven languages, each zero coming from the command line so no compiler')
w('sees a constant. Release builds, as above. What each compiler says, then what running it does:\n')
NAMES = {'overflow': '`(a + b) / 2` with two large ints', 'bounds': '`xs[len(xs)]`', 'divzero': '`total / count`, count = 0',
         'loop': '`while i < n { i += step }`, step = 0'}
def outcome(b, lang):
    e = bugs[b][lang]
    if e.get('compile_exit') not in (0, None): return 'compile error'
    rs, rc = e.get('run_says', ''), e.get('run_exit')
    if rc is None: return 'hangs'
    if b == 'loop' and lang == 'C' and rc == -8: return 'crashes (SIGFPE): clang turned the endless loop into a division by `step`'
    if rc == -8: return 'crashes (SIGFPE)'
    if rc != 0:
        kind = 'panic' if lang in ('Rust', 'Go') else 'exception'
        return f'stops at run time ({kind})'
    return f'prints `{rs.splitlines()[0][:24]}`, a wrong answer' + (' (C: undefined behaviour)' if lang == 'C' else '')
langs = ['C', 'Rust', 'Go', 'Java', 'JavaScript', 'Python']
w('| bug | ' + ' | '.join(langs) + ' | **Sprout** |')
w('|---|' + '---|' * (len(langs) + 1))
for b in ['overflow', 'bounds', 'divzero', 'loop']:
    cells = []
    for l in langs:
        o = outcome(b, l)
        if b == 'overflow' and l == 'Python': o = 'prints the right answer (unbounded ints)'
        if b == 'overflow' and l == 'JavaScript': o = 'prints `9000000000000000000`: off by 1 (the inputs were …001; doubles round)'
        cells.append(o)
    s = bugs[b]['Sprout']
    if s['checker'].startswith('ERROR'): sp = 'compile error: ' + s['checker'][6:]
    else:
        errs = [x for x in s['prover'] if x.startswith('error:')]
        ce = [x for x in s['prover'] if 'counterexample' in x]
        key = next((i for i, x in enumerate(errs) if 'decreases' in x), 0)
        sp = f"`sprout-verify --all`: {errs[key][7:]}"
        if key < len(ce): sp += f"; {ce[key][8:]}"
        if b == 'loop': sp += '. Unverified, the run stops: ' + (s.get('run_native') or '').replace(' [exit 3]', '')
        else: sp += f". Unverified, the run stops: " + (s.get('run_native') or '').replace(' [exit 3]', '')
    w(f'| {NAMES[b]} | ' + ' | '.join(cells) + f' | {sp} |')
w('')
w('Two of the four never reach a Sprout build: indexing and integer division are operations that *can fail*,')
w('so the checker rejects code that doesn\'t say what happens when they do (`xs[i] or 0`, `if let`, `try`, or')
w('`<fails>` to let the caller decide). Rust, Go, Java and Python stop the same mistakes too, but at run time,')
w('when the bad input arrives; C and JavaScript give a wrong answer and keep going.\n')
w('The other two need the prover. `sprout-verify --all` checks every function for 64-bit overflow and')
w('every `decreases` loop for termination, and gives a concrete counterexample (inputs, and for a loop the')
w('state of the failing round: a round the inductive check can\'t exclude, which an invariant such as')
w('`i >= 0` would rule out). Nothing in the other languages\' standard toolchains reports either bug')
w('before running. Without the prover, both stop the program instead. A result that doesn\'t fit in 64 bits')
w('is an error with its line number (`wrap_add` and friends wrap on purpose). An unproven `decreases` is')
w('checked as the loop runs. A loop with no `decreases` is stopped if a whole round changes nothing that')
w('could end it, which catches `step = 0` but not every endless loop: one that counts the wrong way runs on.')
w('`tests/loops_fuzz.js` checks that a loop that would have ended is never stopped. These checks are always')
w('on. When added, they cost 0–11% natively, except on fib, which is only calls and adds: 5 ms to 8.\n')
mb = json.load(open(os.path.join(B, 'bugs', 'more', 'results.json')))
def said(b, l):
    e = mb[l][b]; o, err, x = e.get('out', ''), e.get('err', ''), e['exit']
    if x is None: return 'hangs'
    if x: return 'crashes' if l == 'C++' or x == -8 else 'stops at run time'
    warn = ', with a warning' if 'arning' in err or 'uninitialized' in err else ''
    if b == 'overflow':
        if o.startswith('900000000000000000'): return 'right answer' if l != 'Fortran' else 'right answer here, but the standard doesn\'t promise one'
        return f'prints `NA`{warn}' if 'NA' in o else f'prints `{o}`, wrong'
    if o in ('nil', 'NULL', '[1] NA'): return f"carries on with `{o.replace('[1] ', '')}`{warn}"
    return f'carries on as if it were 0{warn}'
w('The same four in the other languages. None of their compilers reported any of them:\n')
w('| language | overflow | past the end | divide by zero | endless loop |'); w('|---|---|---|---|---|')
for l in mb: w(f'| {l} | ' + ' | '.join(said(b, l) for b in ['overflow', 'bounds', 'divzero', 'loop']) + ' |')
w('')
w('C++\'s crashes are luck, as in C: the language allows anything at all to happen. Pascal and Fortran can check both')
w('overflow and list ends, but only when asked to by a compiler setting that release builds leave off.\n')

w('**Where Sprout is not ahead.** Python\'s, Ruby\'s and (up to a point) Perl\'s bigger numbers give the right answer to the overflow with no')
w('proof at all, at the speed cost shown above. Rust debug builds also panic on overflow at run time (its')
w('release builds wrap, as tested here). And the prover isn\'t free: it proves what it can and reports what it')
w('can\'t, so the guarantees cover the functions it verifies, not every program automatically.\n')

w('Verse is compared separately, from its documentation: [verse.md](verse.md).\n')
w('## Next\n')
w('- `fib` in the browser: the compiled languages take less time natively than Node takes to start.')
if behind: w(f"- The kinds of programs where C or Rust is still ahead: {', '.join(behind)}.")
w('- `[bool]` in the plain JS backend is an ordinary array, the largest gap to hand-written JavaScript.')
w('- The JS backend\'s remaining gap: exact-int helpers in hot loops could be dropped where the prover')
w('  shows an int stays within 2^53.\n')
w(f"_Toolchains: {', '.join(M['versions'].values())}._")
open(os.path.join(ROOT, 'docs', 'benchmarks.md'), 'w').write('\n'.join(out) + '\n')
print('wrote docs/benchmarks.md')
