# Sprout against other languages

Two questions: is Sprout fast, and does it stop bugs the others let through? Everything here
is measured by scripts in [`benchmarks/`](../benchmarks) and can be rerun:

```
python3 benchmarks/run.py         # speed: 7 programs x 9 implementations
python3 benchmarks/bugs/run.py    # the same 4 bugs in 7 languages
python3 benchmarks/more/run.py    # both again, in the other popular languages
python3 benchmarks/bugs/more/run.py
python3 benchmarks/report.py      # rewrites this page from the results
```

## Speed

Each program is the same algorithm in every language and prints a checksum; a time only counts
if the checksum matches the others (it did, for all 63 runs). Best of 25 runs, the languages taking turns (Python: 1 run), in
milliseconds, on 4 cores of an x86_64 cloud machine. Lower is better.

| program | Sprout native | Sprout JS | Sprout mixed (Wasm) | C | Rust | Go | Java | JavaScript (Node) | Python |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fib | **7** | 54 | 31 | 8 | 8 | 13 | 49 | 46 | 241 |
| sieve | 124 | 756 | 191 | **123** | 127 | 127 | 188 | 198 | 3,763 |
| mandelbrot | **51** | 193 | 123 | 151 | 151 | 156 | 206 | 191 | 14,456 |
| nbody | 137 | 407 | 138 | **135** | 140 | 166 | 225 | 214 | 9,911 |
| quicksort | 346 | 934 | 441 | **290** | 325 | 323 | 422 | 674 | 9,829 |
| sort | 95 | 547 | 380 | 490 | **95** | 340 | 422 | 2,298 | 3,039 |
| words | **129** | 242 | 251 | 146 | 152 | 134 | 284 | 242 | 1,385 |

- **fib**: recursive Fibonacci of 32: calls and int adds
- **sieve**: primes below 20 million in a `[bool]`: one big array, strided writes
- **mandelbrot**: 1000×1000 Mandelbrot, 200 iterations: float math in nested loops
- **nbody**: 5-body gravity, 2 million steps: floats in small arrays, `sqrt`
- **quicksort**: sort 3 million pseudo-random ints: recursion and swaps
- **sort**: the same 3 million ints through each language's own sort (C: `qsort`, Rust: `sort_unstable`, Go: `slices.Sort`)
- **words**: count 2 million generated words in a map: strings and hashing

### What it shows

**Native Sprout is in C's range on 7 of 7 programs** (fib 0.90×, sieve 1.0×, mandelbrot 0.34×, nbody 1.0×, quicksort 1.2×, sort 0.19×, words 0.88× of C's time), while checking every array
index the way Rust, Go and Java do and C does not.

**The JavaScript backend, which needs no install and runs in any browser, is within 0.24×–3.8× of hand-written JavaScript** (fib 1.2×, sieve 3.8×, mandelbrot 1.0×, nbody 1.9×, quicksort 1.4×, sort 0.24×, words 1.0×), and 4.4×–75.0× faster than Python. The gap to plain JavaScript is the price of Sprout's guarantees on a JavaScript engine: exact 64-bit ints (a JS number silently loses precision past 2^53; Sprout switches to BigInt there and stops past 64 bits, like native), bounds checks that turn `xs[i]` past the end into a handled failure instead of `undefined`, and rollback of failed code.

**Mixed mode compiles typed functions to WebAssembly.** It is within 5% of the JS backend or faster on every program.

| program | Sprout JS | mixed (Wasm) | mixed, V8 optimizer forced | C |
|---|---:|---:|---:|---:|
| fib | 54 | 31 | 35 | 8 |
| sieve | 756 | 191 | 151 | 123 |
| mandelbrot | 193 | 123 | 126 | 151 |
| nbody | 407 | 138 | 145 | 135 |
| quicksort | 934 | 441 | 458 | 290 |
| sort | 547 | 380 | 386 | 490 |
| words | 242 | 251 | 257 | 146 |

V8 runs new WebAssembly in its baseline compiler and moves a function to the optimizing one only for its next call, so one long call never sped up. (JavaScript loops can switch in the middle.) Sprout now works around it: a loop still going after 16,384 rounds moves to a copy of itself in its own function, called once per 65,536 rounds, so V8 optimizes it within a few calls. The forced column (`node --no-liftoff`, which a browser can't be given) is about the same now, so little is left to gain this way.

**Startup and builds.** Sprout compiles a program in 5–15 ms (excluded above, and shown by `benchmarks/sprout_run.js`). Node starts in 24 ms (included above for Sprout JS/mixed and for Node). A native Sprout build (Sprout to LLVM IR, then clang) took 179 ms for fib, against 85 ms for C, 3,122 ms for Go and 7,407 ms for Rust. The first build on a machine also compiles Sprout's C runtime, about 0.7 s, which is then cached.

### The other popular languages

The same programs in the rest of the 20 most used languages, with a few more. Every time shown is for a run that
printed the right answer: the best of 7, or a single run where one takes over 3 seconds. Startup is included, as above.
Sprout, C and Python are from the table above, to compare with.

| language | fib | sieve | mandelbrot | nbody | quicksort | sort | words |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Sprout, native** | 7 | 124 | 51 | 137 | 346 | 95 | 129 |
| **Sprout, WebAssembly** | 31 | 191 | 123 | 138 | 441 | 380 | 251 |
| C | 8 | 123 | 151 | 135 | 290 | 490 | 146 |
| Python | 241 | 3,763 | 14,456 | 9,911 | 9,829 | 3,039 | 1,385 |
| C++ | 10 | 138 | 158 | 125 | 315 | 293 | 123 |
| C# | 49 | 171 | 195 | 185 | 467 | 427 | 284 |
| Visual Basic | 50 | 211 | 192 | 190 | 493 | 444 | 306 |
| Kotlin | 60 | 218 | 245 | 236 | 471 | 460 | 346 |
| Swift | 19 | 151 | 161 | 248 | 396 | 374 | 180 |
| Dart | 20 | 151 | 186 | 174 | 372 | 981 | 203 |
| Fortran | 5 | 130 | 184 | 112 | 352 | – | – |
| Object Pascal | 14 | 136 | 200 | 140 | 329 | 534 | 563 |
| PHP | 68 | 1,000 | 216 | 778 | 834 | 1,012 | 169 |
| Perl | 787 | 6,306 | 15,016 | 14,454 | 9,996 | 1,731 | 298 |
| Ruby | 267 | 3,579 | 9,356 | 14,113 | 5,006 | 868 | 733 |
| Lua | 133 | 2,043 | 2,161 | 6,437 | 1,931 | 1,380 | 677 |
| LuaJIT | 21 | 790 | 160 | 389 | 721 | 1,296 | 147 |
| R | 2,581 | 5,394 | 9,437 | 22,948 | 19,860 | 960 | 12,514 |
| Octave | 31,182 | 34,493 | 7,307 | – | – | 12,648 | – |
| SQL (SQLite) | – | – | 46,394 | – | – | 4,248 | 1,594 |

A dash: the language has no way to say it (SQL has no arrays, Fortran no built-in sort or map), or it was left out (Octave).

**Where another language beats native Sprout** by more than 5%: C++ on nbody, quicksort; Fortran on fib, nbody.

**Where one beats Sprout as WebAssembly**, the version that needs nothing installed: C++ on fib, sieve, nbody, quicksort, sort, words; C# on sieve; Swift on fib, sieve, quicksort, words; Dart on fib, sieve, quicksort, words; Fortran on fib, sieve, nbody, quicksort; Object Pascal on fib, sieve, quicksort; PHP on words; LuaJIT on fib, words.

What these are: Visual Basic and C# on .NET 8, Kotlin on the same Java as above, MATLAB through Octave (MATLAB itself
needs a licence and is faster), Delphi through Free Pascal, SQL through SQLite, Lua also through LuaJIT.
**Not measured, and why:** TypeScript runs as the JavaScript above, with the types removed. Assembly is what the C compiler
writes here; by hand it could be faster than anything in these tables. Scratch programs aren't text and run on a page made
for lessons. Shell and PowerShell start other programs, so they would measure those.

### Blood

[Blood](https://github.com/anomalyco/blood) (0.0.19) is a new compiled language that also makes WebAssembly. These were timed
together, taking turns (11 rounds, the best of each, all answers right), so compare within this table only. *Tuned* is Blood built
for this processor with `--opt 3 --lto full`; Sprout and C are always built for it. The web columns run in Node:
the best call, then the first call.

| program | Sprout | Blood | Blood, tuned | C | Sprout, web | Blood, web |
|---|---:|---:|---:|---:|---:|---:|
| fib | **7** | 11 | 10 | 7 | 15 (17) | **13** (14) |
| sieve | 121 | **115** | 121 | 124 | 116 (169) | **109** (216) |
| mandelbrot | **47** | 141 | 145 | 140 | **106** (112) | 140 (192) |
| nbody | **130** | **130** | **127** | 123 | 118 (121) | **110** (173) |
| quicksort | **329** | **326** | **320** | 263 | 367 (403) | **333** (375) |
| sort | 91 | 71 | **67** | 446 | 128 (150) | **72** (103) |
| words | 106 | **98** | **94** | 122 | 173 (202) | **156** (175) |

Bold: the fastest of the two languages, or within 5% of it. `words` in Sprout's web column is partly JavaScript: lists of strings
don't stay in WebAssembly yet.

**Size.** The smallest web program, fib, is 1.8 KB of Sprout after gzip and 1.3 KB of Blood. Sprout's file holds the JavaScript that loads it and checks
what it's given; Blood's is WebAssembly alone, and needs some JavaScript to load it. Native `words`: Sprout 90 KB, Blood 139, C 16.

**Bugs.** Blood's compiler accepts all four of the bugs below. When run, it stops the overflow, the bad index and the
division with a message and a line number, and the endless loop hangs. Its contracts are checked as the program runs, not proven.
It has things Sprout doesn't: ownership checks with no reference counting, property tests and model checking in the
language, and libraries for desktop windows. `python3 benchmarks/blood.py` runs this comparison.

### Found and fixed while running these

The first run of this comparison found Sprout far slower than it should be. Each cause was fixed in the
compiler, with tests, not by changing the benchmark programs:

| program | native before | native now | JS before | JS now |
|---|---:|---:|---:|---:|
| sieve | 1,768 | 124 | 1,656 | 756 |
| nbody | 3,219 | 137 | 4,404 | 407 |
| quicksort | 1,197 | 346 | 2,453 | 934 |
| words | 147 | 129 | 411 | 242 |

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
- **Recursion unrolled (native).** Small functions that call themselves are inlined into themselves a few
  levels, which LLVM doesn't do. This is why fib is faster than C with its overflow checks on.
- **`sort` (all backends).** A radix sort for numbers and a merge sort for strings, chosen by type. C's `qsort`
  calls a function for every comparison.
- **No transaction for read-only code (native and JS).** `if xs[i]` and `xs[i] or d` set up a full
  transaction every time. A condition that can't write anything has nothing to roll back, so it now just
  jumps to its handler, and on a typed array `xs[i] or d` is a plain bounds test.
- **Typed array access (JS).** Every index went through one generic helper shared with maps, which V8
  can't specialize. Typed arrays with int indexes now use their own path, with the write inlined.
- **One byte per flag (native).** A `[bool]` took 8 bytes per element, so sieve's 20 million flags were
  160 MB and the run was limited by memory. They now take 20 MB, as in C.
- **One byte per flag (WebAssembly).** The same change there took mixed-mode sieve from 784 ms.
- **Mandelbrot runs eight pixels at once (native).** Sprout works out by itself that the pixels don't affect each other. C compilers don't do this for a loop whose inner loop stops at different times; C written by hand with vector instructions could. It took 119 ms before.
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

- nbody, the only program well behind C natively.
- `[bool]` in the plain JS backend is an ordinary array, the largest gap to hand-written JavaScript.
- The JS backend's remaining gap: exact-int helpers in hot loops could be dropped where the prover
  shows an int stays within 2^53.

_Toolchains: Ubuntu clang version 18.1.3 (1ubuntu1), rustc 1.97.0 (2d8144b78 2026-07-07), go version go1.27.5 linux/amd64, openjdk version "21.0.13.1" 2026-11-17, v22.24.0, Python 3.13.18._
