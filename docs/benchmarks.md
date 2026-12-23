# Sprout against other languages

Two questions: is Sprout fast, and does it stop bugs the others let through? Everything here
is measured by scripts in [`benchmarks/`](../benchmarks) and can be rerun:

```
python3 benchmarks/run.py         # speed: 7 programs x 9 implementations
python3 benchmarks/kinds/run.py   # speed: 16 more kinds of programs, against C, Rust and JavaScript
python3 benchmarks/bugs/run.py    # the same 4 bugs in 7 languages
python3 benchmarks/more/run.py    # both again, in the other popular languages
python3 benchmarks/bugs/more/run.py
python3 benchmarks/report.py      # rewrites this page from the results
```

## Speed

Each program is the same algorithm in every language and prints a checksum; a time only counts
if the checksum matches the others (it did, for all 63 runs). Best of 25 runs (of 2 where one takes over 3 seconds), the languages taking turns, in
milliseconds, on 4 cores of an x86_64 cloud machine. Lower is better.

Every time is that of a whole command. Sprout mixed is the program as one JavaScript file (`sprout build --js`), Sprout JS the
same without its WebAssembly, both run as
`node program.js`, so they include the 17 ms Node takes to start; so does JavaScript's column.

| program | Sprout native | Sprout JS | Sprout mixed (Wasm) | C | Rust | Go | Java | JavaScript (Node) | Python |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fib | **3** | 44 | 23 | 6 | 7 | 11 | 42 | 38 | 193 |
| sieve | **23** | 665 | 46 | 96 | 93 | 102 | 148 | 154 | 2,667 |
| mandelbrot | **30** | 163 | 66 | 124 | 126 | 124 | 174 | 149 | 12,928 |
| nbody | **59** | 334 | 85 | 107 | 116 | 135 | 166 | 176 | 7,322 |
| quicksort | **109** | 762 | 180 | 244 | 266 | 262 | 343 | 541 | 7,292 |
| sort | **40** | 410 | 58 | 384 | 72 | 260 | 301 | 1,513 | 1,691 |
| words | **26** | 184 | 64 | 106 | 113 | 98 | 206 | 181 | 664 |

- **fib**: recursive Fibonacci of 32: calls and int adds
- **sieve**: primes below 20 million in a `[bool]`: one big array, strided writes
- **mandelbrot**: 1000×1000 Mandelbrot, 200 iterations: float math in nested loops
- **nbody**: 5-body gravity, 2 million steps: floats in small arrays, `sqrt`
- **quicksort**: sort 3 million pseudo-random ints: recursion and swaps
- **sort**: the same 3 million ints through each language's own sort (C: `qsort`, Rust: `sort_unstable`, Go: `slices.Sort`)
- **words**: count 2 million generated words in a map: strings and hashing

### What it shows

**Native Sprout against C: faster on 7 of 7 (fib 0.46×, sieve 0.24×, mandelbrot 0.24×, nbody 0.55×, quicksort 0.45×, sort 0.10×, words 0.25× of its time)**, while checking every array index the way Rust, Go and Java do and C does not.

**Sprout as WebAssembly against C, with Node's start counted: faster on 6 of 7 (sieve 0.48×, mandelbrot 0.53×, nbody 0.79×, quicksort 0.74×, sort 0.15×, words 0.61× of its time); slower on fib 3.56×.** `fib` can't be won this way: Node takes longer to start than C takes to finish.

Of the others in the table, these are more than 5% faster than the WebAssembly version: Rust on fib; Go on fib.

Until 23 December 2026 the two web columns here were 10 to 35 ms too low. They were timed inside Node as a run with its compiling, less a
second compile, and a second compile is much quicker than a first. Now the whole command is timed, as for every other language.

**The JavaScript backend, which needs no install and runs in any browser, is within 0.27×–4.3× of hand-written JavaScript** (fib 1.2×, sieve 4.3×, mandelbrot 1.1×, nbody 1.9×, quicksort 1.4×, sort 0.27×, words 1.0×), and 3.6×–79.2× faster than Python. The gap to plain JavaScript is the price of Sprout's guarantees on a JavaScript engine: exact 64-bit ints (a JS number silently loses precision past 2^53; Sprout switches to BigInt there and stops past 64 bits, like native), bounds checks that turn `xs[i]` past the end into a handled failure instead of `undefined`, and rollback of failed code.

**Mixed mode compiles typed functions to WebAssembly.** It is within 5% of the JS backend or faster on every program.

| program | Sprout JS | mixed (Wasm) | mixed, V8 optimizer forced | C |
|---|---:|---:|---:|---:|
| fib | 44 | 23 | 22 | 6 |
| sieve | 665 | 46 | 48 | 96 |
| mandelbrot | 163 | 66 | 70 | 124 |
| nbody | 334 | 85 | 89 | 107 |
| quicksort | 762 | 180 | 183 | 244 |
| sort | 410 | 58 | 61 | 384 |
| words | 184 | 64 | 68 | 106 |

V8 runs new WebAssembly in its baseline compiler and moves a function to the optimizing one only for its next call, so one long call never sped up. (JavaScript loops can switch in the middle.) Sprout now works around it: a loop still going after 16,384 rounds moves to a copy of itself in its own function, called once per 65,536 rounds, so V8 optimizes it within a few calls. A long loop inside another does the same. The forced column (`node --no-liftoff`, which a browser can't be given) is about the same now, so little is left to gain this way.

**Startup and builds.** Compiling isn't in the times above, for any language that does it beforehand. Sprout took 16–24 ms to turn one of these into JavaScript, and 32–136 with WebAssembly, on first use. Node starts in 17 ms (included above for Sprout JS/mixed and for Node). A native Sprout build (Sprout to LLVM IR, then clang) took 209 ms for fib, against 62 ms for C, 145 ms for Go and 106 ms for Rust. The first build on a machine also compiles Sprout's C runtime, about 0.7 s, which is then cached.

### The other popular languages

The same programs in the rest of the 20 most used languages, with a few more. Every time shown is for a run that
printed the right answer: the best of 7, or of 2 where one takes over 3 seconds. Startup is included, as above.
Sprout, C and Python are from the table above, to compare with.

| language | fib | sieve | mandelbrot | nbody | quicksort | sort | words |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Sprout, native** | 3 | 23 | 30 | 59 | 109 | 40 | 26 |
| **Sprout, WebAssembly** | 23 | 46 | 66 | 85 | 180 | 58 | 64 |
| C | 6 | 96 | 124 | 107 | 244 | 384 | 106 |
| Python | 193 | 2,667 | 12,928 | 7,322 | 7,292 | 1,691 | 664 |
| C++ | 6 | 98 | 126 | 99 | 239 | 214 | 96 |
| C# | 32 | 120 | 150 | 132 | 353 | 344 | 211 |
| Visual Basic | 34 | 151 | 150 | 134 | 384 | 346 | 211 |
| Kotlin | 46 | 140 | 182 | 156 | 338 | 325 | 223 |
| Swift | 14 | 105 | 131 | 187 | 304 | 277 | 140 |
| Dart | 16 | 104 | 144 | 123 | 290 | 724 | 154 |
| Julia | 539 | 654 | 672 | 838 | 825 | 639 | 959 |
| Fortran | 4 | 94 | 149 | 92 | 286 | – | – |
| Object Pascal | 11 | 103 | 165 | 95 | 264 | 382 | 389 |
| PHP | 50 | 687 | 167 | 574 | 668 | 715 | 123 |
| Perl | 578 | 4,530 | 7,810 | 8,625 | 5,395 | 1,211 | 227 |
| Ruby | 187 | 2,631 | 5,942 | 9,278 | 3,561 | 683 | 548 |
| Lua | 104 | 1,531 | 1,471 | 3,474 | 1,448 | 1,074 | 514 |
| LuaJIT | 18 | 523 | 130 | 306 | 523 | 981 | 121 |
| R | 1,656 | 3,810 | 5,302 | 11,829 | 11,150 | 659 | 5,128 |
| Octave | 21,663 | 21,280 | 3,766 | – | – | 8,352 | – |
| SQL (SQLite) | – | – | 27,925 | – | – | 2,324 | 1,176 |

A dash: the language has no way to say it (SQL has no arrays, Fortran no built-in sort or map), or it was left out (Octave).

Julia compiles as it starts, so most of its times are that. **Its work alone**, the best of 5 runs once compiled: fib 10, sieve 88, mandelbrot 124, nbody 97, quicksort 238, sort 65, words 375 ms. Even so, native Sprout with its startup is faster on all of them.

**Where another language beats native Sprout** by more than 5%: nowhere here.

**Where one beats Sprout as WebAssembly**, the version that needs nothing installed: C++ on fib; Swift on fib; Dart on fib; Fortran on fib; Object Pascal on fib; LuaJIT on fib.

What these are: Visual Basic and C# on .NET 8, Kotlin on the same Java as above, MATLAB through Octave (MATLAB itself
needs a licence and is faster), Delphi through Free Pascal, SQL through SQLite, Lua also through LuaJIT.
**Not measured, and why:** TypeScript runs as the JavaScript above, with the types removed. Assembly is what the C compiler
writes here; by hand it could be faster than anything in these tables. Scratch programs aren't text and run on a page made
for lessons. Shell and PowerShell start other programs, so they would measure those.

### Blood

[Blood](https://github.com/anomalyco/blood) (0.0.19) is a new compiled language that also makes WebAssembly. These were timed
together, taking turns (9 rounds, the best of each, all answers right), so compare within this table only. *Tuned* is Blood built
for this processor with `--opt 3 --lto full`; Sprout and C are always built for it. The web columns run in Node:
the best call, then the first call.

| program | Sprout | Blood | Blood, tuned | C | Sprout, web | Blood, web |
|---|---:|---:|---:|---:|---:|---:|
| fib | **3** | 9 | 9 | 6 | **3** (5) | 12 (13) |
| sieve | **24** | 93 | 94 | 95 | **22** (26) | 96 (178) |
| mandelbrot | **33** | 120 | 126 | 125 | **41** (46) | 124 (170) |
| nbody | **60** | 117 | 114 | 112 | **58** (62) | 105 (164) |
| quicksort | **111** | 280 | 279 | 244 | **154** (165) | 305 (339) |
| sort | **44** | 67 | 66 | 390 | **30** (45) | 69 (98) |
| words | **29** | 90 | 82 | 106 | **40** (43) | 138 (149) |

Bold: the fastest of the two languages, or within 5% of it.

**Size.** The smallest web program, fib, is 2.3 KB of Sprout after gzip and 1.3 KB of Blood. Sprout's file holds the JavaScript that loads it and checks
what it's given; Blood's is WebAssembly alone, and needs some JavaScript to load it. Native `words`: Sprout 150 KB, Blood 139, C 16.

**Bugs.** Blood's compiler accepts all four of the bugs below. When run, it stops the overflow, the bad index and the
division with a message and a line number, and the endless loop hangs. Its contracts are checked as the program runs, not proven.
It has things Sprout doesn't: ownership checks with no reference counting, property tests and model checking in the
language, and libraries for desktop windows. `python3 benchmarks/blood.py` runs this comparison.

### Sixteen other kinds of programs

Seven programs say little about the eighth, so these were written to look for places where Sprout is behind: trees, grids, tables
of text, small records. Best of 11 runs taking turns, in milliseconds, Node's start included in the last two columns. C is built with
`clang -O3`, Rust with `opt-level=3`, both for this processor.

| program | what it does | Sprout, native | C | Rust | Sprout, web | JavaScript |
|---|---|---:|---:|---:|---:|---:|
| collatz | the longest chain of "halve it, or triple it and add one" below two million | 494 | **295** | **294** | **650** | 2699 |
| edit | how many changes turn one word of 6,000 letters into another | **49** | 128 | 82 | **150** | 285 |
| flips | turning round the front of every order of ten numbers (fannkuch) | 167 | **156** | 186 | **228** | 285 |
| fsort | two million floats, sorted by the language's own sort | 66 | 264 | **56** | **177** | 201 |
| hash | SHA-256 of eight million bytes, written out | 39 | **32** | **32** | **92** | **90** |
| heap | the shortest ways through a grid, with a heap kept in two lists | 108 | **41** | **41** | 136 | **111** |
| life | the game of life, 512 by 512, 100 rounds | 145 | **115** | 132 | **208** | 304 |
| machine | a small machine that runs a program of its own, 30 million steps | 120 | **45** | **45** | **144** | 190 |
| matmul | two matrices of 500 by 500 floats multiplied | **32** | **31** | **31** | **65** | 184 |
| queens | eleven queens on a board, tried and undone | 11 | **9** | **9** | **32** | 35 |
| rays | rays against spheres, with small structs handed around | **19** | 25 | 23 | **53** | 68 |
| records | a list of 100,000 small records that move, 200 rounds | 35 | **33** | 56 | **108** | 276 |
| search | a search tree of 200,000 numbers kept in a list, a million look-ups | **98** | 141 | 155 | **137** | 264 |
| ssort | 300,000 short texts, sorted by the language's own sort | **24** | 82 | 51 | 363 | **176** |
| table | a text of 300,000 lines taken apart and added up in a map | **36** | 49 | 39 | 620 | **233** |
| trees | binary trees, made and thrown away | 381 | **130** | **130** | 322 | **150** |

Bold: the fastest of the native ones, and of the two that run in Node, or within 5% of it.

Native Sprout is ahead of both C and Rust on 5 of the 16 (edit, rays, search, ssort, table), even with the faster of the two on matmul, and **behind on 10**: collatz (1.7×), flips (1.1×), fsort (1.2×), hash (1.2×), heap (2.6×), life (1.3×), machine (2.7×), queens (1.2×), records (1.1×), trees (2.9×), as a share of the faster one's time. On the web it's ahead of plain JavaScript on 11 and behind on heap, ssort, table, trees.

The C programs do what C programs usually do: `qsort` with a function that compares, `malloc` for each piece of a tree. Written with more
care some would be faster, and so would the others.

### Found and fixed while running these

The first run of this comparison found Sprout far slower than it should be. Each cause was fixed in the
compiler, with tests, not by changing the benchmark programs:

| program | native before | native now | JS before | JS now |
|---|---:|---:|---:|---:|
| sieve | 1,768 | 23 | 1,656 | 665 |
| nbody | 3,219 | 59 | 4,404 | 334 |
| quicksort | 1,197 | 109 | 2,453 | 762 |
| words | 147 | 26 | 411 | 184 |

- **Undo log on fresh arrays (native).** Code inside `or`/`try` keeps an undo log so a failure can roll
  writes back. Arrays made *inside* that code didn't exist when it started, so nothing about them needs
  undoing, but native builds logged every write anyway (54% of nbody's instructions). Arrays and bytes
  now carry a transaction clock stamp; writes to ones born inside the innermost open context skip the
  log, tested inline. A byte slice is a view into older memory, so it inherits its source's stamp:
  `examples/19.sp` checks both, and a deliberately broken build fails it.
- **Alias information (native).** LLVM assumed an element store could change an array's length or
  data pointer, so it reloaded both on every access. The IR now carries type-based alias tags, and the
  undo-log call declares that it only reads program memory.
- **Array variables kept in registers (native).** Each array argument sat in a slot whose address went to
  the runtime, so LLVM reloaded the array's length, data pointer and stamp on every access. The stores are
  now written out inline, and arguments are marked as valid, aligned pointers, so those loads move out of
  loops. nbody went from 188 to 134 ms and quicksort from 331 to 282.
- **Checked once, not every round (native).** Before a nest of `for` loops, one test decides whether every
  index stays in range, no write needs undo logging and the arrays don't overlap. If so, a copy of the loop
  with no checks runs. C compilers must assume two array pointers can overlap; Sprout checks. Fuzzed against
  the JavaScript backend by `tests/fastloops_fuzz.js`.
- **Checked once, not every round (WebAssembly).** The same test now guards an unchecked copy there, and every
  such loop keeps its arrays' addresses and lengths at hand. Timed side by side, nbody went from 475 to
  174 ms and sieve from 287 to 128.
- **Functions that call themselves (native and WebAssembly).** Copies of a small one stand in for its own calls, a few
  levels deep, and each call first looks whether it would return at once. LLVM does neither by itself. This is why
  fib is faster than C with its overflow checks on: 4.7 to 2.5 ms natively.
- **`sort` (all backends).** A radix sort for numbers and a merge sort for strings, chosen by type. C's `qsort`
  calls a function for every comparison.
- **No transaction for read-only code (native and JS).** `if xs[i]` and `xs[i] or d` set up a full
  transaction every time. A condition that can't write anything has nothing to roll back, so it now just
  jumps to its handler, and on a typed array `xs[i] or d` is a plain bounds test.
- **Typed array access (JS).** Every index went through one generic helper shared with maps, which V8
  can't specialize. Typed arrays with int indexes now use their own path, with the write inlined.
- **Flags kept as bits (native and WebAssembly).** A `[bool]` first took 8 bytes per element, then one. Where a
  function makes a long list of flags for itself and crosses out every so-manieth one, as a sieve does, they are
  now kept 64 to a word: 2.5 MB for sieve's 20 million, not 20. Crossing out and looking for the next one still on
  then take a word at a time. sieve went from 81 to 22 ms natively, and from 114 to 46 as WebAssembly. The other
  languages' sieves use a byte per flag; written with bits by hand they would be faster too.
- **Sharing out around a value, 64 places at a time (native and WebAssembly).** The inner loop of quicksort swaps
  small numbers to the front one by one, and the processor guesses wrong half the time. Sprout recognizes the loop
  and notes 64 answers at once, without guessing: 202 to 107 ms natively, 294 to 182 as WebAssembly. The list ends up in
  exactly the order the loop as written gives.
- **Small lists in registers (native and WebAssembly).** nbody's lists have five places. Sprout plays one round of the
  loop through while compiling, keeps the lists in registers and does the arithmetic two numbers at a time. It checks
  first that the lists are as long as they look. 87 to 58 ms natively, 120 to 86 as WebAssembly.
- **Short text without loops (WebAssembly).** Copied, compared and hashed up to 32 bytes at a time; the hash of a
  joined text goes on from that of its start. words went from 138 to 69 ms.
- **How big numbers can get (native and WebAssembly).** Sprout works out the smallest and largest value of every whole
  number, and leaves out the overflow checks that can't fire. Together with sorting inside the list itself, sort went
  from 81 to 62 ms as WebAssembly.
- **Looking for something, many places at a time (native and WebAssembly).** A loop such as `if a[i - 1] > a[i] { return i }`
  asks about eight or sixteen places at once after its first eight rounds: two to three times faster on long lists.
- **Mandelbrot runs eight pixels at once (native).** Sprout works out by itself that the pixels don't affect each other. C compilers don't do this for a loop whose inner loop stops at different times; C written by hand with vector instructions could. It took 119 ms before. As WebAssembly it does the same with vectors of two: 121 to 64 ms, since it keeps only what the pixels still running need.
- **Small structs are plain numbers (native).** A struct with only numbers in it has no block of memory of its own: it lives in
  registers, or in a list one after the other. rays went from 503 to 19 ms, search from 924 to 98, records from 75 to 35.
- **A `try` with nothing to put back (native and WebAssembly).** What a failure would have to undo is worked out while compiling, and
  so is which places in lists are certainly there. Most tries cost next to nothing now: matmul went from 950 to 32 ms natively and
  from 327 to 65 as WebAssembly, flips from 2,678 to 167 and from 617 to 228.
- **Text, 16 bytes at a time (native).** Short text is joined, compared and hashed without loops, in memory from our own lists of
  free blocks; joining several pieces, counting in a map and going over `split(...)` make nothing in between. words went
  from 72 to 26 ms, table from 173 to 37, ssort from 121 to 24.
- **Text that grows (native and WebAssembly).** `s += x` puts the new letters behind the old ones instead of copying the whole text,
  also in a list, a struct or a map, inside a `try`, and after something looked at it.
- **Long WebAssembly loops (mixed).** See above; nbody took 1,018 ms before and mandelbrot 308.
- **`array(n, v)` (JS)** filled 20 million slots through a per-element callback; plain values now use `fill`.

## Bugs the language stops

The same four mistakes in seven languages, each zero coming from the command line so no compiler
sees a constant. Release builds, as above. What each compiler says, then what running it does:

| bug | C | Rust | Go | Java | JavaScript | Python | **Sprout** |
|---|---|---|---|---|---|---|---|
| `(a + b) / 2` with two large ints | prints `-223372036854775808`, a wrong answer (C: undefined behaviour) | prints `-223372036854775808`, a wrong answer | prints `-223372036854775808`, a wrong answer | prints `-223372036854775808`, a wrong answer | prints `9000000000000000000`: off by 1 (the inputs were …001; doubles round) | prints the right answer (unbounded ints) | `sprout-verify --all`: this addition can overflow: its result might not fit in a 64-bit int; counterexample: a = -1, b = -9223372036854775808. Unverified, the run stops: integer overflow: 9000000000000000000 + 9000000000000000000 doesn't fit in 64 bits (line 2) |
| `xs[len(xs)]` | prints `140728666266792`, a wrong answer (C: undefined behaviour) | stops at run time (panic) | stops at run time (panic) | stops at run time (exception) | prints `undefined`, a wrong answer | stops at run time (exception) | compile error: indexing can fail, and nothing here handles the failure |
| `total / count`, count = 0 | crashes (SIGFPE) | stops at run time (panic) | stops at run time (panic) | stops at run time (exception) | prints `Infinity`, a wrong answer | stops at run time (exception) | compile error: integer '/' (divisor might be zero) can fail, and nothing here handles the failure |
| `while i < n { i += step }`, step = 0 | crashes (SIGFPE): clang turned the endless loop into a division by `step` | hangs | hangs | hangs | hangs | hangs | `sprout-verify --all`: can't prove `decreases n - i` goes down on every iteration; counterexample: n = 0, step = 0, in a round where i = -1, steps = 0 (an invariant can rule that round out if it can't happen). Unverified, the run stops: contract broken: decreases n - i (line 5) |

Two of the four never reach a Sprout build: indexing and integer division are operations that *can fail*,
so the checker rejects code that doesn't say what happens when they do (`xs[i] or 0`, `if let`, `try`, or
`<fails>` to let the caller decide). Rust, Go, Java and Python stop the same mistakes too, but at run time,
when the bad input arrives; C and JavaScript give a wrong answer and keep going.

The other two need the prover. `sprout-verify --all` checks every function for 64-bit overflow and
every `decreases` loop for termination, and gives a concrete counterexample (inputs, and for a loop the
state of the failing round: a round the inductive check can't exclude, which an invariant such as
`i >= 0` would rule out). Nothing in the other languages' standard toolchains reports either bug
before running. Without the prover, both stop the program instead. A result that doesn't fit in 64 bits
is an error with its line number (`wrap_add` and friends wrap on purpose). An unproven `decreases` is
checked as the loop runs. A loop with no `decreases` is stopped if a whole round changes nothing that
could end it, which catches `step = 0` but not every endless loop: one that counts the wrong way runs on.
`tests/loops_fuzz.js` checks that a loop that would have ended is never stopped. These checks are always
on. When added, they cost 0–11% natively, except on fib, which is only calls and adds: 5 ms to 8.

The same four in the other languages. None of their compilers reported any of them:

| language | overflow | past the end | divide by zero | endless loop |
|---|---|---|---|---|
| C++ | prints `0`, wrong | crashes | crashes | crashes |
| C# | prints `-223372036854775808`, wrong | stops at run time | stops at run time | hangs |
| Visual Basic | stops at run time | stops at run time | stops at run time | hangs |
| Kotlin | prints `-223372036854775808`, wrong | stops at run time | stops at run time | hangs |
| Swift | stops at run time | stops at run time | stops at run time | hangs |
| Dart | prints `-223372036854775808`, wrong | stops at run time | stops at run time | hangs |
| Fortran | right answer here, but the standard doesn't promise one | carries on as if it were 0 | crashes | hangs |
| Object Pascal | prints `-223372036854775808`, wrong | carries on as if it were 0 | stops at run time | hangs |
| PHP | stops at run time | carries on with `NULL`, with a warning | stops at run time | hangs |
| Perl | right answer | carries on as if it were 0, with a warning | stops at run time | hangs |
| Ruby | right answer | carries on with `nil` | stops at run time | hangs |
| Lua | prints `-223372036854775808`, wrong | carries on with `nil` | stops at run time | hangs |
| R | prints `NA`, with a warning | carries on with `NA` | carries on with `NA` | hangs |

C++'s crashes are luck, as in C: the language allows anything at all to happen. Pascal and Fortran can check both
overflow and list ends, but only when asked to by a compiler setting that release builds leave off.

**Where Sprout is not ahead.** Python's, Ruby's and (up to a point) Perl's bigger numbers give the right answer to the overflow with no
proof at all, at the speed cost shown above. Rust debug builds also panic on overflow at run time (its
release builds wrap, as tested here). And the prover isn't free: it proves what it can and reports what it
can't, so the guarantees cover the functions it verifies, not every program automatically.

Verse is compared separately, from its documentation: [verse.md](verse.md).

## Next

- `fib` in the browser: the compiled languages take less time natively than Node takes to start.
- The kinds of programs where C or Rust is still ahead: collatz, flips, fsort, hash, heap, life, machine, queens, records, trees.
- `[bool]` in the plain JS backend is an ordinary array, the largest gap to hand-written JavaScript.
- The JS backend's remaining gap: exact-int helpers in hot loops could be dropped where the prover
  shows an int stays within 2^53.

_Toolchains: Ubuntu clang version 18.1.3 (1ubuntu1), rustc 1.97.0 (2d8144b78 2026-07-07), go version go1.27.5 linux/amd64, openjdk version "21.0.13.1" 2026-11-17, v22.24.0, Python 3.13.18._
