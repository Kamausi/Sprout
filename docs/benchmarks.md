# Sprout against other languages

Two questions: is Sprout fast, and does it stop bugs the others let through? Everything here
is measured by scripts in [`benchmarks/`](../benchmarks) and can be rerun:

```
python3 benchmarks/run.py         # speed: 7 programs x 9 implementations
python3 benchmarks/bugs/run.py    # the same 4 bugs in 7 languages
python3 benchmarks/report.py      # rewrites this page from the results
```

## Speed

Each program is the same algorithm in every language and prints a checksum; a time only counts
if the checksum matches the others (it did, for all 63 runs). Best of 25 runs, the languages taking turns (Python: 1 run), in
milliseconds, on 2 cores of an x86_64 cloud machine. Lower is better.

| program | Sprout native | Sprout JS | Sprout mixed (Wasm) | C | Rust | Go | Java | JavaScript (Node) | Python |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fib | **6** | 45 | 30 | 6 | 7 | 11 | 44 | 40 | 366 |
| sieve | 111 | 651 | 227 | 109 | **102** | 110 | 164 | 167 | 4,228 |
| mandelbrot | **40** | 186 | 110 | 120 | 117 | 125 | 181 | 162 | 12,076 |
| nbody | 107 | 312 | 319 | **103** | 107 | 127 | 155 | 178 | 8,460 |
| quicksort | 266 | 735 | 535 | **228** | 251 | 271 | 337 | 515 | 7,331 |
| sort | **66** | 445 | 462 | 395 | 70 | 275 | 313 | 1,521 | 2,282 |
| words | **92** | 211 | 213 | 101 | 108 | 106 | 224 | 174 | 1,067 |

- **fib**: recursive Fibonacci of 32: calls and int adds
- **sieve**: primes below 20 million in a `[bool]`: one big array, strided writes
- **mandelbrot**: 1000×1000 Mandelbrot, 200 iterations: float math in nested loops
- **nbody**: 5-body gravity, 2 million steps: floats in small arrays, `sqrt`
- **quicksort**: sort 3 million pseudo-random ints: recursion and swaps
- **sort**: the same 3 million ints through each language's own sort (C: `qsort`, Rust: `sort_unstable`, Go: `slices.Sort`)
- **words**: count 2 million generated words in a map: strings and hashing

### What it shows

**Native Sprout is in C's range on 7 of 7 programs** (fib 0.88×, sieve 1.0×, mandelbrot 0.33×, nbody 1.0×, quicksort 1.2×, sort 0.17×, words 0.91× of C's time), while checking every array
index the way Rust, Go and Java do and C does not.

**The JavaScript backend, which needs no install and runs in any browser, is within 0.29×–3.9× of hand-written JavaScript** (fib 1.1×, sieve 3.9×, mandelbrot 1.1×, nbody 1.8×, quicksort 1.4×, sort 0.29×, words 1.2×), and 5.1×–65.0× faster than Python. The gap to plain JavaScript is the price of Sprout's guarantees on a JavaScript engine: exact 64-bit ints (a JS number silently loses precision past 2^53; Sprout switches to BigInt there and stops past 64 bits, like native), bounds checks that turn `xs[i]` past the end into a handled failure instead of `undefined`, and rollback of failed code.

**Mixed mode compiles typed functions to WebAssembly.** It is within 5% of the JS backend or faster on every program.

| program | Sprout JS | mixed (Wasm) | mixed, V8 optimizer forced | C |
|---|---:|---:|---:|---:|
| fib | 45 | 30 | 34 | 6 |
| sieve | 651 | 227 | 197 | 109 |
| mandelbrot | 186 | 110 | 111 | 120 |
| nbody | 312 | 319 | 319 | 103 |
| quicksort | 735 | 535 | 534 | 228 |
| sort | 445 | 462 | 423 | 395 |
| words | 211 | 213 | 215 | 101 |

V8 runs new WebAssembly in its baseline compiler and moves a function to the optimizing one only for its next call, so one long call never sped up. (JavaScript loops can switch in the middle.) Sprout now works around it: a loop still going after 16,384 rounds moves to a copy of itself in its own function, called once per 65,536 rounds, so V8 optimizes it within a few calls. The forced column (`node --no-liftoff`, which a browser can't be given) is about the same now, so little is left to gain this way.

**Startup and builds.** Sprout compiles a program in 5–15 ms (excluded above, and shown by `benchmarks/sprout_run.js`). Node starts in 19 ms (included above for Sprout JS/mixed and for Node). A native Sprout build (Sprout to LLVM IR, then clang) took 176 ms for fib, against 73 ms for C, 440 ms for Go and 351 ms for Rust. The first build on a machine also compiles Sprout's C runtime, about 0.7 s, which is then cached.

### Found and fixed while running these

The first run of this comparison found Sprout far slower than it should be. Each cause was fixed in the
compiler, with tests, not by changing the benchmark programs:

| program | native before | native now | JS before | JS now |
|---|---:|---:|---:|---:|
| sieve | 1,768 | 111 | 1,656 | 651 |
| nbody | 3,219 | 107 | 4,404 | 312 |
| quicksort | 1,197 | 266 | 2,453 | 735 |
| words | 147 | 92 | 411 | 211 |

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

**Where Sprout is not ahead.** Python's unbounded ints give the right answer to the overflow with no
proof at all, at the speed cost shown above. Rust debug builds also panic on overflow at run time (its
release builds wrap, as tested here). And the prover isn't free: it proves what it can and reports what it
can't, so the guarantees cover the functions it verifies, not every program automatically.

Verse is compared separately, from its documentation: [verse.md](verse.md).

## Next

- nbody, the only program well behind C natively.
- `[bool]` in the plain JS backend is an ordinary array, the largest gap to hand-written JavaScript.
- The JS backend's remaining gap: exact-int helpers in hot loops could be dropped where the prover
  shows an int stays within 2^53.

_Toolchains: Ubuntu clang version 18.1.3 (1ubuntu1), rustc 1.97.0 (2d8144b78 2026-07-07), go version go1.24.7 linux/amd64, openjdk version "21.0.13.1" 2026-11-17, v22.23.5, Python 3.13.18._
