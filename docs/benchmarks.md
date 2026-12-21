# Sprout against other languages

Two questions: is Sprout fast, and does it stop bugs the others let through? Everything here
is measured by scripts in [`benchmarks/`](../benchmarks) and can be rerun:

```
python3 benchmarks/run.py         # speed: 6 programs x 9 implementations
python3 benchmarks/bugs/run.py    # the same 4 bugs in 7 languages
python3 benchmarks/report.py      # rewrites this page from the results
```

## Speed

Each program is the same algorithm in every language and prints a checksum; a time only counts
if the checksum matches the others (it did, for all 54 runs). Best of 10 runs, the languages taking turns (Python: 1 run), in
milliseconds, on 2 cores of an x86_64 cloud machine. Lower is better.

| program | Sprout native | Sprout JS | Sprout mixed (Wasm) | C | Rust | Go | Java | JavaScript (Node) | Python |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fib | **5** | 45 | 31 | 7 | 8 | 11 | 44 | 42 | 330 |
| sieve | 116 | 749 | 784 | 118 | 116 | **113** | 157 | 174 | 3,433 |
| mandelbrot | 142 | 163 | 147 | 124 | **124** | 130 | 171 | 156 | 12,976 |
| nbody | 204 | 336 | 340 | **110** | 113 | 128 | 157 | 178 | 10,643 |
| quicksort | 344 | 875 | 580 | **262** | 271 | 312 | 379 | 565 | 7,594 |
| words | **101** | 223 | 226 | 122 | 108 | 106 | 243 | 181 | 837 |

- **fib**: recursive Fibonacci of 32: calls and int adds
- **sieve**: primes below 20 million in a `[bool]`: one big array, strided writes
- **mandelbrot**: 1000×1000 Mandelbrot, 200 iterations: float math in nested loops
- **nbody**: 5-body gravity, 2 million steps: floats in small arrays, `sqrt`
- **quicksort**: sort 3 million pseudo-random ints: recursion and swaps
- **words**: count 2 million generated words in a map: strings and hashing

### What it shows

**Native Sprout is in C's range on 5 of 6 programs** (fib 0.77×, sieve 1.0×, mandelbrot 1.1×, quicksort 1.3×, words 0.83× of C's time), while checking every array
index the way Rust, Go and Java do and C does not. The rest: nbody 1.8×.

**The JavaScript backend, which needs no install and runs in any browser, is within 1.0×–4.3× of hand-written JavaScript** (fib 1.1×, sieve 4.3×, mandelbrot 1.0×, nbody 1.9×, quicksort 1.5×, words 1.2×), and 3.8×–79.5× faster than Python. The gap to plain JavaScript is the price of Sprout's guarantees on a JavaScript engine: exact 64-bit ints (a JS number silently loses precision past 2^53; Sprout switches to BigInt there and wraps at 64 bits like native), bounds checks that turn `xs[i]` past the end into a handled failure instead of `undefined`, and rollback of failed code.

**Mixed mode compiles typed functions to WebAssembly.** It is within 5% of the JS backend or faster on every program.

| program | Sprout JS | mixed (Wasm) | mixed, V8 optimizer forced | C |
|---|---:|---:|---:|---:|
| fib | 45 | 31 | 30 | 7 |
| sieve | 749 | 784 | 726 | 118 |
| mandelbrot | 163 | 147 | 171 | 124 |
| nbody | 336 | 340 | 419 | 110 |
| quicksort | 875 | 580 | 550 | 262 |
| words | 223 | 226 | 228 | 122 |

V8 runs new WebAssembly in its baseline compiler and moves a function to the optimizing one only for its next call, so one long call never sped up. (JavaScript loops can switch in the middle.) Sprout now works around it: a loop still going after 16,384 rounds moves to a copy of itself in its own function, called once per 65,536 rounds, so V8 optimizes it within a few calls. The forced column (`node --no-liftoff`, which a browser can't be given) is about the same now, so little is left to gain this way.

**Startup and builds.** Sprout compiles a program in 5–15 ms (excluded above, and shown by `benchmarks/sprout_run.js`). Node starts in 23 ms (included above for Sprout JS/mixed and for Node). A native Sprout build (Sprout to LLVM IR, then clang) took 1,051 ms for fib, against 78 ms for C, 154 ms for Go and 353 ms for Rust.

### Found and fixed while running these

The first run of this comparison found Sprout far slower than it should be. Each cause was fixed in the
compiler, with tests, not by changing the benchmark programs:

| program | native before | native now | JS before | JS now |
|---|---:|---:|---:|---:|
| sieve | 1,768 | 116 | 1,656 | 749 |
| nbody | 3,219 | 204 | 4,404 | 336 |
| quicksort | 1,197 | 344 | 2,453 | 875 |
| words | 147 | 101 | 411 | 223 |

- **Undo log on fresh arrays (native).** Code inside `or`/`try` keeps an undo log so a failure can roll
  writes back. Arrays made *inside* that code didn't exist when it started, so nothing about them needs
  undoing, but native builds logged every write anyway (54% of nbody's instructions). Arrays and bytes
  now carry a transaction clock stamp; writes to ones born inside the innermost open context skip the
  log, tested inline. A byte slice is a view into older memory, so it inherits its source's stamp:
  `examples/19.sp` checks both, and a deliberately broken build fails it.
- **Alias information (native).** LLVM assumed an element store could change an array's length or
  data pointer, so it reloaded both on every access. The IR now carries type-based alias tags, and the
  undo-log call declares that it only reads program memory.
- **No transaction for read-only code (native and JS).** `if xs[i]` and `xs[i] or d` set up a full
  transaction every time. A condition that can't write anything has nothing to roll back, so it now just
  jumps to its handler, and on a typed array `xs[i] or d` is a plain bounds test.
- **Typed array access (JS).** Every index went through one generic helper shared with maps, which V8
  can't specialize. Typed arrays with int indexes now use their own path, with the write inlined.
- **One byte per flag (native).** A `[bool]` took 8 bytes per element, so sieve's 20 million flags were
  160 MB and the run was limited by memory. They now take 20 MB, as in C.
- **Long WebAssembly loops (mixed).** See above; nbody took 1,018 ms before and mandelbrot 308.
- **`array(n, v)` (JS)** filled 20 million slots through a per-element callback; plain values now use `fill`.

## Bugs the language stops

The same four mistakes in seven languages, each zero coming from the command line so no compiler
sees a constant. Release builds, as above. What each compiler says, then what running it does:

| bug | C | Rust | Go | Java | JavaScript | Python | **Sprout** |
|---|---|---|---|---|---|---|---|
| `(a + b) / 2` with two large ints | prints `-223372036854775808`, a wrong answer (C: undefined behaviour) | prints `-223372036854775808`, a wrong answer | prints `-223372036854775808`, a wrong answer | prints `-223372036854775808`, a wrong answer | prints `9000000000000000000`: off by 1 (the inputs were …001; doubles round) | prints the right answer (unbounded ints) | `sprout-verify --all`: this addition can overflow: its result might not fit in a 64-bit int; counterexample: a = -1, b = -9223372036854775808. Unverified, it wraps like C: `-223372036854775808` |
| `xs[len(xs)]` | prints `140724014878168`, a wrong answer (C: undefined behaviour) | stops at run time (panic) | stops at run time (panic) | stops at run time (exception) | prints `undefined`, a wrong answer | stops at run time (exception) | compile error: indexing can fail, and nothing here handles the failure |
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
before running. Without the prover the overflow wraps exactly as in C, Go, Java and Rust release builds;
a loop that has a `decreases` clause the prover hasn't proven is checked as it runs (new in this pass), so
it stops with a broken contract instead of hanging.

**Where Sprout is not ahead.** Python's unbounded ints give the right answer to the overflow with no
proof at all, at the speed cost shown above. Rust debug builds also panic on overflow at run time (its
release builds wrap, as tested here). And the prover isn't free: it proves what it can and reports what it
can't, so the guarantees cover the functions it verifies, not every program automatically.

## Next

- Sieve on the JS and WebAssembly backends, the largest gap to plain JavaScript. `[bool]` still takes
  more than a byte per flag there; packing it is the first thing to try.
- The JS backend's remaining gap: exact-int helpers in hot loops could be dropped where the prover
  shows an int stays within 2^53.

_Toolchains: Ubuntu clang version 18.1.3 (1ubuntu1), rustc 1.97.0 (2d8144b78 2026-07-07), go version go1.24.7 linux/amd64, openjdk version "21.0.13.1" 2026-11-17, v22.23.5, Python 3.13.18._
