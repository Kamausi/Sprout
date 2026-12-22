# Handoff

Written 22 December 2026. Read [CLAUDE.md](CLAUDE.md) first for how things work; this is where they stand.

- **Version:** 0.5.0, on `main`. All 184 checks in `tests/run.js` pass, and every random tester was clean when last run.
- **Playground artifact:** https://claude.ai/artifact/CiPispq2skQmwL51K8z6TF (private to Blake; matches `playground/index.html` as of this handoff)
- **Town page artifact:** https://claude.ai/artifact/NGmxv8D8Yt1uhyowCFuGpz (private to Blake; built from `examples/web/`)

## Speed today

Milliseconds, best of 25 (`docs/benchmarks.md`). This run was on a slower machine than earlier ones, so compare across a row, not with old tables:

| Program | Native | C | WebAssembly | Hand-written JavaScript |
|---|---:|---:|---:|---:|
| fib | 8 | 9 | 33 | 50 |
| sieve | 112 | 118 | 177 | 189 |
| mandelbrot | 51 | 181 | 143 | 220 |
| nbody | 153 | 149 | 146 | 246 |
| quicksort | 390 | 329 | 724 | 723 |
| sort | 109 | 540 | 557 | 1985 |
| words | 138 | 149 | 296 | 252 |

## Done most recently

- **Walking maps and crowds**, asked for by Blake after seeing Blood's `navcat.blood` (no source for it could be found; Blood's own compiler isn't public yet either). `std/checked/navmesh.sp` and `std/checked/crowd.sp` follow Recast and Detour. Compared with navcat (JavaScript): the same polygons on 400 random levels, and the same routes on 1,800 random trips. A 60 by 60 level takes about 168 ms in WebAssembly, navcat 160, Recast's C++ in WebAssembly 40. One step of a 400-person crowd takes about 7 ms, navcat 11.
- **Data can stay in WebAssembly between calls** (`src/live.js`: `Sprout.open`, `sprout build --web`). `examples/web/` is a page made with it: town, map, crowd and a small WebGPU renderer, with a plain canvas where there's no WebGPU.
- In headless Chromium a WebGPU canvas is lost at once unless it's started with `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader --enable-features=Vulkan --use-vulkan=swiftshader --use-angle=vulkan`. Even then screenshots can come out white; read the texture back.
- WebAssembly no longer records writes to memory made since the current `try` or failing call began: undoing drops that memory anyway. Building a map got 4 times faster. Each condition was broken on purpose and a tester caught it.
- **A branch that leaves gives no value:** `let x = if a { 1 } else { return 9 }` is now an int. Before, it was untyped: slow on the web and refused by native (`examples/44.sp`).
- Fixed: native refused `[[], []]` where a `[[int]]` was wanted.
- Fixed: ints and floats now mean the same on every backend, such as an int stored where a float is wanted, or a float too big to become an int (`examples/42.sp`, `tests/numbers_fuzz.js`).
- **Maps are faster on JavaScript:** `m[k] or d`, `if let v = m[k]` and `m[k] = v` on typed maps are now direct lookups, without exceptions. `words` went from 258 to 209 ms side by side (hand-written JavaScript: 197), and a counting loop from 200 to 138. Not in the benchmark table yet.
- Fixed a crash on JavaScript: in `xs[i % n] or d` or `xs[ys[i]] or d`, a failure while working out the index skipped the fallback. The other backends were right.
- Fixed a wrong answer in WebAssembly: `m[k] += 1` with a missing key, inside a `try`, didn't put local variables back (`examples/41.sp`, as for the crash above).
- Variables can be named `String`, `Object`, `Number` and so on without clashing with the generated JavaScript.
- `tests/maps_fuzz.js`: random programs with maps, on every backend.
- **Failures handled on the spot now compile to WebAssembly:** `f(x) or 0`, `if let`, and calls inside `try`, at any depth. Side by side, before and after: a lookup with `or` 451 to 90 ms (JavaScript 274), a `try` that undoes its writes 373 to 35, recursion that fails 78 to 9. `matrix.det` on its own got slower (about 75 to 100 ms; JavaScript takes 1100): its writes are now recorded one by one so that a failure can undo them.
- The undo log grows when it needs to, instead of starting the whole call again on JavaScript at 65,536 writes. Loops that write a list many times over record the whole list once and then run at full speed.
- Fixed three kinds of wrong answer, all older than this change (`examples/40.sp`): in WebAssembly, passing `&ps[0]` together with `ps`, or the same struct twice, gave the function two copies; an element replaced while someone held the old one by reference (`&ps[0]`, `for &x in ps`) stayed connected to it; and on JavaScript, undoing a list replaced its structs, so an outer undo missed them.
- `tests/fails_fuzz.js`: random programs that fail and are caught, plus a small program for each condition above.
- WebAssembly now handles arrays inside structs, enums and other arrays, and `sort()` of numbers and bools. An array held in two places is copied in once, so it stays one array. A test doing `matrix.det` and `matrix.mul` on a 150 by 150 matrix went from 1050 ms on JavaScript to about 125.
- Copying arrays in for each call could cost far more than the call: reading one row of a big grid in a loop was up to 80 times slower than plain JavaScript for a flat array, and thousands of times for a nested one. Each function now times one call in 8 (`meter` in `src/wasm.js`) and leaves the next calls to JavaScript when copying dominates.
- Passing the same array twice no longer sends the call to JavaScript.
- `tests/nested_fuzz.js`: random programs that share, nest, sort and undo arrays.
- The benchmark table above is from before this change; `sort` in WebAssembly is about 25% faster now (513 to 376 ms side by side).
- Contracts that are checked as the program runs now compile to WebAssembly (`requires`, `ensures`, `assert`, `invariant`, `decreases`, `forall`, `exists`, and `old` of numbers and structs). When one doesn't hold, the call reruns on JavaScript, which reports it. In a side-by-side run against JavaScript: `rand.unit` 594 to 77 ms, `rand.normal` 519 to 63, `rand.shuffle` 137 to 34, `stats.variance` 322 to 102. These are not in the benchmark table.
- Fixed a wrong answer in WebAssembly: inside a `try`, `pop` then `push` writes over the old last element, and a failure didn't bring it back (`examples/38.sp`).
- Fixed `old(p.x)`, `old(ps[0].x)` and `old(a_global)`: on JavaScript they read the changed value, so correct programs were stopped (`examples/37.sp`).
- Leaving a `try` with `return`, `break` or `continue` many times no longer fills WebAssembly's undo log, which made the whole call start again on JavaScript.
- `fn f() -> int {}` is now an error; it used to compile and return nothing.
- `tests/contracts_fuzz.js`: random programs with contracts, plus a small program for each thing that can break.
- WebAssembly checks a loop's array indexes once, before it starts, and then runs an unchecked copy, as native already did. The analysis is shared (`src/fastloops.js`). Even loops that keep their checks no longer reload each array's address and length. nbody runs about 2.7× faster and sieve 2.2×.
- Fixed a native crash: an index named by `if let x = ...` was checked against its value from before the loop, so valid programs could read outside an array (`examples/36.sp`).
- `tests/fastloops_fuzz.js` now covers WebAssembly too, and has one small program for each condition that keeps the unchecked copy safe.
- Float loops run eight rounds side by side, natively and in WebAssembly.
- `rand`, `stats` and `matrix` library modules.
- Floats print with the Schubfach method, about 55× faster than before.
- Several native memory and ordering bugs fixed, with `tests/order_fuzz.js` to keep them fixed.

## Next, in order

1. **Prove more.** Floats and structs can't be verified yet, so five library modules check their contracts at runtime.
2. **Reference counting with reuse** (Perceus) for native code that builds many strings and structs.
3. **More library:** FFT, primes.
4. **Loops with one guarded index.** `if x > 0 { g[i - 1] }` makes the whole nest take the checked copy, on both backends, because the analysis ignores the `if`. Common in grid code; the gain isn't measured.
5. **Strings and maps in WebAssembly's own memory.** Today they are JavaScript values there, so arrays of strings alone would gain nothing: all the work stays in JavaScript. A hand-written C version of `words` with everything in memory took about 130 ms against 200 for hand-written JavaScript. That's the ceiling, and it's a large project.

## Already settled: don't redo

- **Quicksort against C (about 1.2×).** Removing *every* check by hand gains only 7%, less than half the gap, and compiler flags don't help. Proving bounds (Pentagons, octagons) can't close it. Details in `docs/algorithms.md`.
- **Running only two rounds at a time** with WebAssembly-sized vectors gained nothing in a native trial. Eight at a time does.

## Known gaps

- **Struct names are shared by the whole program.** A module's struct clashes with one of the same name in the user's file ("declared twice"), and `navmesh.NavMesh` isn't a type you can write. That's why the names in `navmesh.sp` start with Nav.
- **Map building is about 4 times slower than Recast's C++.** Removing every check saves at most 10%. The likely cause is that each number takes 8 bytes in WebAssembly memory; smaller ints in lists would be the thing to try.
- Structs are passed to WebAssembly functions field by field, so programs with big structs compile large: the town page is 740 KB (210 KB zipped).
- With `Sprout.open`, a contract that breaks or an int past 2^53 stops the call without saying which line; `Sprout.load` does say.
- Native can't build: untyped code, `<suspends>` functions (`sync`, `race`, `spawn`), closures, `open`. It says why, and `sprout run` still works.
- A contract that uses `old(...)`, `forall`, `exists` or reads an array blocks a native build until it's proven. WebAssembly now runs them, so the same could be done natively.
- `stats.quantile` and `stats.median` now run in WebAssembly but take the same time as on JavaScript: the sort is nearly all of it, and it's the same sort.
- A call that passes `&ps[i]` along with a list that could hold the same struct stays on JavaScript, and so does a `for &x in ps` that replaces elements of `ps`'s type.
- `old(xs[i])` inside a `forall` keeps a function on JavaScript.
- Not in this repo: the package commands (`sprout add`, test, bench), the VS Code extension, sources for the bundled packages.
- The Verse comparison (`benchmarks/verse/`) has never been compiled: it needs Fortnite's editor.
- **Unanswered from Blake:** he wanted his starred GitHub repos checked for anything useful. They couldn't be read from the last environment. `gh api user/starred` works if `gh` is signed in as him.
- Blake says Claude Duet has worked on Sprout too, so run `git pull` before starting.

## Setting up

Node 18 or later runs everything except native builds. Those need clang (18 was used). Optional: valgrind; Playwright with Chromium; rustc, go and java for benchmarks.

```
git clone https://github.com/Kamausi/Sprout.git && cd Sprout
node tests/run.js
```
