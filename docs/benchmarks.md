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
| fib | **5** | 45 | 20 | 6 | 7 | 10 | 38 | 36 | 194 |
| sieve | **82** | 601 | 101 | 95 | 93 | 96 | 139 | 152 | 2,576 |
| mandelbrot | **41** | 158 | 100 | 125 | 126 | 129 | 173 | 153 | 10,316 |
| nbody | 91 | 322 | **84** | 106 | 111 | 134 | 163 | 170 | 7,793 |
| quicksort | **208** | 734 | 269 | 241 | 259 | 257 | 336 | 532 | 8,257 |
| sort | **46** | 417 | 72 | 384 | 72 | 263 | 303 | 1,495 | 2,441 |
| words | **73** | 193 | 123 | 104 | 116 | 98 | 200 | 182 | 797 |

- **fib**: recursive Fibonacci of 32: calls and int adds
- **sieve**: primes below 20 million in a `[bool]`: one big array, strided writes
- **mandelbrot**: 1000×1000 Mandelbrot, 200 iterations: float math in nested loops
- **nbody**: 5-body gravity, 2 million steps: floats in small arrays, `sqrt`
- **quicksort**: sort 3 million pseudo-random ints: recursion and swaps
- **sort**: the same 3 million ints through each language's own sort (C: `qsort`, Rust: `sort_unstable`, Go: `slices.Sort`)
- **words**: count 2 million generated words in a map: strings and hashing

### What it shows

**Native Sprout is in C's range on 7 of 7 programs** (fib 0.78×, sieve 0.86×, mandelbrot 0.33×, nbody 0.86×, quicksort 0.86×, sort 0.12×, words 0.70× of C's time), while checking every array
index the way Rust, Go and Java do and C does not.

**The JavaScript backend, which needs no install and runs in any browser, is within 0.28×–4.0× of hand-written JavaScript** (fib 1.2×, sieve 4.0×, mandelbrot 1.0×, nbody 1.9×, quicksort 1.4×, sort 0.28×, words 1.1×), and 4.1×–65.1× faster than Python. The gap to plain JavaScript is the price of Sprout's guarantees on a JavaScript engine: exact 64-bit ints (a JS number silently loses precision past 2^53; Sprout switches to BigInt there and stops past 64 bits, like native), bounds checks that turn `xs[i]` past the end into a handled failure instead of `undefined`, and rollback of failed code.

**Mixed mode compiles typed functions to WebAssembly.** It is within 5% of the JS backend or faster on every program.

| program | Sprout JS | mixed (Wasm) | mixed, V8 optimizer forced | C |
|---|---:|---:|---:|---:|
| fib | 45 | 20 | 21 | 6 |
| sieve | 601 | 101 | 102 | 95 |
| mandelbrot | 158 | 100 | 113 | 125 |
| nbody | 322 | 84 | 97 | 106 |
| quicksort | 734 | 269 | 280 | 241 |
| sort | 417 | 72 | 74 | 384 |
| words | 193 | 123 | 125 | 104 |

V8 runs new WebAssembly in its baseline compiler and moves a function to the optimizing one only for its next call, so one long call never sped up. (JavaScript loops can switch in the middle.) Sprout now works around it: a loop still going after 16,384 rounds moves to a copy of itself in its own function, called once per 65,536 rounds, so V8 optimizes it within a few calls. A long loop inside another does the same. The forced column (`node --no-liftoff`, which a browser can't be given) is about the same now, so little is left to gain this way.

**Startup and builds.** Sprout compiles a program in 5–15 ms (excluded above, and shown by `benchmarks/sprout_run.js`). Node starts in 20 ms (included above for Sprout JS/mixed and for Node). A native Sprout build (Sprout to LLVM IR, then clang) took 147 ms for fib, against 63 ms for C, 476 ms for Go and 356 ms for Rust. The first build on a machine also compiles Sprout's C runtime, about 0.7 s, which is then cached.

### The other popular languages

The same programs in the rest of the 20 most used languages, with a few more. Every time shown is for a run that
printed the right answer: the best of 7, or a single run where one takes over 3 seconds. Startup is included, as above.
Sprout, C and Python are from the table above, to compare with.

| language | fib | sieve | mandelbrot | nbody | quicksort | sort | words |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Sprout, native** | 5 | 82 | 41 | 91 | 208 | 46 | 73 |
| **Sprout, WebAssembly** | 20 | 101 | 100 | 84 | 269 | 72 | 123 |
| C | 6 | 95 | 125 | 106 | 241 | 384 | 104 |
| Python | 194 | 2,576 | 10,316 | 7,793 | 8,257 | 2,441 | 797 |
| C++ | 6 | 100 | 125 | 98 | 248 | 226 | 97 |
| C# | 32 | 121 | 152 | 134 | 365 | 351 | 220 |
| Visual Basic | 34 | 150 | 153 | 137 | 398 | 357 | 215 |
| Kotlin | 47 | 144 | 184 | 156 | 352 | 334 | 227 |
| Swift | 14 | 106 | 131 | 186 | 307 | 282 | 139 |
| Dart | 16 | 104 | 145 | 126 | 291 | 737 | 153 |
| Julia | 10,727 | 661 | 698 | 853 | 864 | 635 | 963 |
| Fortran | 4 | 96 | 149 | 92 | 290 | – | – |
| Object Pascal | 11 | 104 | 165 | 96 | 274 | 393 | 407 |
| PHP | 51 | 659 | 167 | 583 | 681 | 722 | 130 |
| Perl | 597 | 4,475 | 7,927 | 8,948 | 5,468 | 1,201 | 230 |
| Ruby | 192 | 2,594 | 5,970 | 9,313 | 3,661 | 681 | 551 |
| Lua | 108 | 1,523 | 1,480 | 3,462 | 1,448 | 1,076 | 518 |
| LuaJIT | 19 | 571 | 131 | 305 | 529 | 990 | 124 |
| R | 4,789 | 3,527 | 5,368 | 11,994 | 11,201 | 660 | 4,814 |
| Octave | 24,412 | 21,361 | 3,999 | – | – | 8,514 | – |
| SQL (SQLite) | – | – | 28,403 | – | – | 2,373 | 1,194 |

A dash: the language has no way to say it (SQL has no arrays, Fortran no built-in sort or map), or it was left out (Octave).

Julia compiles as it starts, so most of its times are that. **Its work alone**, the best of 5 runs once compiled: fib 10, sieve 94, mandelbrot 122, nbody 97, quicksort 241, sort 70, words 392 ms. Even so, native Sprout with its startup is faster on all of them.

**Where another language beats native Sprout** by more than 5%: Fortran on fib.

**Where one beats Sprout as WebAssembly**, the version that needs nothing installed: C++ on fib, quicksort, words; Swift on fib; Dart on fib; Fortran on fib; Object Pascal on fib; LuaJIT on fib.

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
| fib | **5** | 9 | 9 | 6 | **8** (9) | 12 (13) |
| sieve | **82** | 95 | 93 | 94 | **84** (91) | 90 (157) |
| mandelbrot | **42** | 126 | 126 | 125 | **102** (104) | 129 (173) |
| nbody | **92** | 113 | 112 | 112 | **92** (96) | 103 (163) |
| quicksort | **216** | 275 | 279 | 243 | **266** (280) | 291 (334) |
| sort | **46** | 59 | 57 | 383 | **38** (56) | 60 (83) |
| words | **74** | 88 | 86 | 104 | **112** (113) | 145 (155) |

Bold: the fastest of the two languages, or within 5% of it.

**Size.** The smallest web program, fib, is 1.9 KB of Sprout after gzip and 1.3 KB of Blood. Sprout's file holds the JavaScript that loads it and checks
what it's given; Blood's is WebAssembly alone, and needs some JavaScript to load it. Native `words`: Sprout 103 KB, Blood 139, C 16.

**Bugs.** Blood's compiler accepts all four of the bugs below. When run, it stops the overflow, the bad index and the
division with a message and a line number, and the endless loop hangs. Its contracts are checked as the program runs, not proven.
It has things Sprout doesn't: ownership checks with no reference counting, property tests and model checking in the
language, and libraries for desktop windows. `python3 benchmarks/blood.py` runs this comparison.

### Found and fixed while running these

The first run of this comparison found Sprout far slower than it should be. Each cause was fixed in the
compiler, with tests, not by changing the benchmark programs:

| program | native before | native now | JS before | JS now |
|---|---:|---:|---:|---:|
| sieve | 1,768 | 82 | 1,656 | 601 |
| nbody | 3,219 | 91 | 4,404 | 322 |
| quicksort | 1,197 | 208 | 2,453 | 734 |
| words | 147 | 73 | 411 | 193 |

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

- `fib` in the browser: C++, Rust, Swift and Fortran take less time natively than Node takes to start.
- `[bool]` in the plain JS backend is an ordinary array, the largest gap to hand-written JavaScript.
- The JS backend's remaining gap: exact-int helpers in hot loops could be dropped where the prover
  shows an int stays within 2^53.

_Toolchains: Ubuntu clang version 18.1.3 (1ubuntu1), rustc 1.97.0 (2d8144b78 2026-07-07), go version go1.27.5 linux/amd64, openjdk version "21.0.13.1" 2026-11-17, v22.24.0, Python 3.13.18._
