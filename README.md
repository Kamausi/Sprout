![Sprout: a programming language](docs/assets/banner.png)

# Sprout

Sprout is a programming language that is easy when you sketch and fast when you're sure.
It aims to solve the two-language problem: you prototype untyped, add types where speed
matters, and the same code runs as JavaScript, as WebAssembly in the browser, or as
native code through LLVM. Contracts on top of that are proven for every input, with a
prover that runs on any device. There is nothing to install.

```
import arrays

fn spread(xs: [int]) -> int requires len(xs) > 0
    requires forall i in 0..len(xs): -1000000 <= xs[i] && xs[i] <= 1000000
    ensures result >= 0 {
  arrays.largest(xs) - arrays.smallest(xs)
}

print(spread([12, -3, 40, 7, 7]))   # 43, and `ensures result >= 0` is proven, not tested
```

## What's in the language

- **Gradual types.** Leave them off to prototype. Fully typed functions compile to
  WebAssembly in the browser and to native code through LLVM.
- **Failure is control flow.** Anything that can fail (an index, a division, a parse) has to
  be handled: `x or default`, `if let`, or `try { } else { }`. A failed `try` undoes its writes.
- **Effects.** `<pure>`, `<fails>`, `<suspends>` and `<unsafe>` say what a function may do,
  and the checker enforces them.
- **Structured concurrency.** `sync`, `race` and `spawn`.
- **Memory.** Reference counting by default, plus `arena { }` blocks for hot code.
- **Data and formats.** Structs, enums with exhaustive `match`, generics and compile-time
  code. Raw bytes and memory-mapped files are in the core, and file formats are libraries.
- **Modules.** `import shapes` finds `shapes.sp` beside your file. Each file has its own types, so your
  `Point` and `shapes.Point` can live side by side.
- **C interop.** Calls over the C ABI, with official packages that wrap zlib, SQLite,
  libwebp, poppler and FFmpeg.
- **Contracts, proven.** `requires`, `ensures`, `invariant`, `assert` and `decreases`, with
  `forall`, `exists` and `old(...)` in specs. They are checked at runtime, or proven for
  every input, in which case the checks are left out of the build. See
  [docs/verification.md](docs/verification.md).

## The prover

`sprout verify` turns each contract into a question for an SMT solver: "can this be false
here?" Sprout ships its own solver, written in JavaScript ([src/smt.js](src/smt.js)), so proofs
run in the browser, on a phone or in Node, with no install.

- **Integers are exact.** In a verified function every `+ - * /` must be proven to stay within
  64 bits, so it can't overflow silently on any backend. `sprout-verify --all` checks every
  function this way, contracts or not. In code that isn't verified, a
  result that doesn't fit stops the program with the line number. `wrap_add`, `wrap_sub` and
  `wrap_mul` wrap, for hashes and the like.
- **Floats are the rounded ones the program computes**, not ideal ones, so a proof still holds after rounding,
  for infinities and for values that aren't a number.
- **Arrays are shared references, as in the language.** The prover tracks which arrays a call
  or a loop can change.
- **A counterexample is checked before it is shown.** When a counterexample depends on
  `forall`/`exists`, it is labelled "possible" instead.
- **It is tested against Z3.** It agrees with Z3 on every example obligation. On 2,000 random
  queries against the current version, it never claimed a proof Z3 refutes, or a
  counterexample Z3 rules out.
- **Z3 is optional.** `bin/sprout-verify file.sp --z3` uses Z3 if it's installed.

## The standard library

`std/` holds modules written in Sprout. Every `ensures`, `invariant` and `assert` in them is
proven, and the test suite fails if one stops proving. That is why they cost nothing at
runtime. Their `requires` are still checked when you call them, unless your own code is
verified, in which case the prover checks each call site instead.

| Module | What's in it |
|---|---|
| `arrays` | `largest`, `smallest`, `index_of`, `contains`, `count`, `sum`, `is_sorted`, `binary_search`, `copy`, `reversed`, `fill`, `swap` |
| `math` | `abs`, `sign`, `min`, `max`, `clamp`, `midpoint`, `isqrt`, `div_floor`, `mod_floor`, `gcd`, `digits`, `checked_add`, `checked_sub` |
| `rand` | `seeded`, `draw`, `between`, `shuffle`, `unit`, `chance`, `normal`, `exponential`: the same seed gives the same numbers on every device |
| `stats` | `sum`, `mean`, `variance`, `stdev`, `median`, `quantile`, `lowest`, `highest`, `fit`, `histogram` |

Three more aren't proven completely, so their contracts are checked as they run:

| Module | What's in it |
|---|---|
| `matrix` | `zeros`, `identity`, `of`, `at`, `transpose`, `add`, `scale`, `mul`, `solve`, `det`, `inverse` |
| `navmesh` | `build` turns a level's triangles into a map of where someone can walk; `path`, `nearest`, `slide` and `sight` use it. Recast's and Detour's methods |
| `crowd` | `start`, `add`, `send`, `step`, `place`: many people finding their way at once, round walls and each other |

For web pages, `page` changes the page, draws and fetches, all from Sprout: [docs/pages.md](docs/pages.md).

The compiled standard library also includes `bin`, `csv`, `json` and `zlib`.

## How it compares

Seven programs in Sprout, C, Rust, Go, Java, JavaScript and Python, plus the same four bugs in
each ([docs/benchmarks.md](docs/benchmarks.md), all rerunnable from `benchmarks/`):

- **Native Sprout against C**, as a share of C's time, with bounds and overflow checks on: faster on fib
  (0.46×), sieve (0.24×), mandelbrot (0.26×), nbody (0.54×), quicksort (0.46×), sort (0.11×), words
  (0.26×). Mandelbrot's lead comes from running eight pixels at once, which the compiler does by itself;
  C written by hand with vector instructions could do the same.
- **In the browser or Node**, with nothing to install, typed code runs as WebAssembly: 0.04–0.74× the
  time of hand-written JavaScript, and 8–194× faster than Python. Against C compiled for the machine,
  with the 17 ms Node takes to start counted against Sprout: faster on sieve (0.52×), mandelbrot (0.60×),
  nbody (0.86×), quicksort (0.72×), sort (0.18×), words (0.69×); slower on fib (4.20×).
- **Against 17 more languages** (Julia, C++, C#, Swift, Kotlin, Dart, Fortran, PHP, Ruby, R, SQL and others): native
  Sprout is the fastest on all seven programs. So is its WebAssembly version, with Node's start counted, except on fib,
  where Node alone takes longer to start than some of them take altogether; [the page](docs/benchmarks.md) has every time.
- **Against Blood**, a new language with the same aims: Sprout is ahead on all seven, natively and on the web.
  The fib program as a web file is 2.3 KB zipped in Sprout, loader included, and 1.3 KB in Blood without one.
- **On 16 other kinds of programs**, written to look for places where Sprout is behind, native Sprout is
  ahead of both C and Rust on 8 (edit, fsort, life, rays, search, ssort, table, trees), even with the
  faster one on queens, records, and takes longer on collatz (1.2×), flips (1.3×), hash (1.1×), heap
  (1.3×), machine (1.1×), matmul (1.3×). That list is what gets worked on next.
- **Bugs:** out-of-bounds indexing and division by zero don't compile until the code says what
  happens. Overflow and a never-ending loop get a counterexample from the prover, and without
  it they stop the program with a line number. The others crash, hang, print a wrong answer or
  (Python's overflow) get it right.

- **Verse** (Epic's language, and the source of Sprout's failure model) can't be run outside
  Fortnite's editor, so it's compared from its documentation: [docs/verse.md](docs/verse.md).

## Try it

- **In your editor:** `sprout lsp` gives live mistakes, suggestions, go-to-definition and safe renames, with an extension for VS Code: [docs/editors.md](docs/editors.md).
- **Playground:** open `playground/index.html` in any browser. It works offline, and the
  Proofs tab proves your code on the device.
- **Node (18 or later):**

```
node -e "require('./src/load.js').run(require('fs').readFileSync('examples/06.sp', 'utf8'))"
bin/sprout run examples/00.sp
bin/sprout build examples/00.sp -o hello                   # a native executable (needs clang)
bin/sprout build examples/00.sp -o hello --portable        # one that runs on other computers too
bin/sprout build examples/00.sp --js -o hello.js           # one JavaScript file for Node or a page, no compiler inside
bin/sprout verify examples/verify/arrays.sp
bin/sprout verify benchmarks/bugs/overflow.sp --all   # check every function, contracts or not
```

- **A whole web page in Sprout:** `sprout build app.sp --page` makes one HTML file ([docs/pages.md](docs/pages.md)):

```
import page
var count = 0
while page.next() {
  page.put("h1", "Clicked " + str(count) + " times")
  if page.button("Add") { count += 1 }
}
```

- **Inside a page you already have:** `sprout build world.sp --web` writes a JavaScript module with the program inside it as
  WebAssembly. Its functions keep their lists and structs in WebAssembly memory between calls, so nothing is
  copied each frame, and `view()` hands a list's numbers straight to WebGPU:

```js
import open from './world.js'
const { fns } = await open()
const world = fns.make(1000)              // a struct that stays in WebAssembly
fns.step(world, 1 / 60)                   // changed in place
gpu.queue.writeBuffer(buffer, 0, Float32Array.from(world.positions.view()))
```

  From Node, `await Sprout.open(source)` gives the same thing. `examples/web/` is a whole page made this way:
  a town, its map, a crowd and a small WebGPU renderer (`node examples/web/build.js`).

- **Native builds** need clang. Without it, typed code still compiles to WebAssembly.
- **Data that leads back to itself** (a list that's inside itself, say) stays in a native program's memory until it ends:
  whatever nothing refers to any more is freed at once, but in such a circle something always does.

## Layout

| Path | What it is |
|---|---|
| `src/` | The compiler: lexer, parser, checker, JS / WebAssembly / LLVM backends, comptime, formatter, linter, verifier (`verify.js`) and solver (`smt.js`) |
| `src/stdlib_bundle.js` | The compiled standard library and official packages, with sample files |
| `std/` | Standard modules written as Sprout files, all proven |
| `std/checked/` | `matrix`, `navmesh`, `crowd` and `page`: not proven completely, so their contracts are checked as they run |
| `bin/sprout` | The command line: `run`, `build`, `check`, `verify`, `fmt` |
| `bin/sprout-verify` | The prover on its own (`sprout verify` calls it) |
| `examples/` | Example programs; `examples/verify/` are the contract examples, `examples/web/` a web page with a crowd in it |
| `editors/vscode/` | The VS Code extension; `tools/vscode.py` packs it, with the compiler inside |
| `playground/` | `build.py` makes `index.html` from `template.html` and the sources |
| [`docs/algorithms.md`](docs/algorithms.md) | The published methods Sprout uses, and the ones worth adding next |
| `benchmarks/` | Speed and bug comparisons with C, Rust, Go, Java, JavaScript, Python, Blood and 17 more languages; `kinds/` holds 16 more kinds of programs, against C, Rust and JavaScript; `report.py` writes `docs/benchmarks.md` |
| `tools/` | Helpers for working on Sprout: compare a program across backends, make a failing one smaller, time builds, check the playground |
| `tests/` | `run.js` checks every example, every proof and the standard library. Files ending in `_fuzz.js` write random programs and compare every backend: the order things happen in, loops that run without checks or several rounds at once, loops that look for something, small lists kept in registers, functions that call themselves, how big numbers can get, flags kept as bits, failures and undoing, places in lists that need no check, structs, arrays inside other things, text and text that grows, maps, numbers and contracts. `prover_fuzz.js` looks for anything the prover claims that isn't true, and `loops_fuzz.js` for a loop that was stopped but would have ended. `live.js`, `shrink.js`, `page.js` and `preview.js` check web builds, `lsp.js` and `vscode.js` the editor support, `names.js` that programs may use any name, and `library.js` compares `rand`, `stats` and `matrix` with independent answers. [CLAUDE.md](CLAUDE.md) says which to run after changing what |

## Tests

```
node tests/run.js              # examples (JS, WebAssembly, native with clang), proofs, std
node tests/run.js 0 4          # the first of four parts, to run all four at once: 0 4, 1 4, 2 4, 3 4
node tests/std_property.js     # 1000 random programs through std, every contract live
python3 playground/build.py    # rebuild the playground (fails if a script doesn't parse)
```

## Not here yet

- The package commands (`sprout add`, test, bench) aren't in this repository, which
  holds the compiler, prover, library, playground and editor support.
- Proofs about enums, globals and single characters of a string: functions using them keep their contracts
  as runtime checks.
- Termination proofs for mutual recursion.
- Rust-style ownership checking.

## License

MIT
