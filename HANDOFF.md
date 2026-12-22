# Handoff

Written 21 December 2026. Read [CLAUDE.md](CLAUDE.md) first for how things work; this is where they stand.

- **Version:** 0.5.0, on `main`. All 148 checks in `tests/run.js` pass, and every random tester was clean when last run.
- **Playground artifact:** https://claude.ai/artifact/CiPispq2skQmwL51K8z6TF (private to Blake; matches `playground/index.html` as of this handoff)

## Speed today

Milliseconds, best of 25 (`docs/benchmarks.md`):

| Program | Native | C | WebAssembly | Hand-written JavaScript |
|---|---:|---:|---:|---:|
| fib | 6 | 6 | 30 | 40 |
| sieve | 111 | 109 | 227 | 167 |
| mandelbrot | 40 | 120 | 110 | 162 |
| nbody | 107 | 103 | 319 | 178 |
| quicksort | 266 | 228 | 535 | 515 |
| sort | 66 | 395 | 462 | 1521 |
| words | 92 | 101 | 213 | 174 |

## Done most recently

- Float loops run eight rounds side by side, natively and in WebAssembly.
- `rand`, `stats` and `matrix` library modules.
- Floats print with the Schubfach method, about 55× faster than before.
- Several native memory and ordering bugs fixed, with `tests/order_fuzz.js` to keep them fixed.

## Next, in order

1. **Browser speed: nbody (1.8× hand-written JavaScript) and sieve (1.4×).** Both compile fully to WebAssembly, so it's the quality of the code, not a fallback. Best lead, not yet measured: every array access there reloads the length and data pointer, checks bounds, and checks whether it needs undo logging. Native avoids that with `planFast` in `llvm.js` (one test before the loop, then an unchecked copy); `wasm.js` has nothing like it. Sharing that analysis the way `lanes.js` is shared looks like the way in. Measure a hand-stripped version first. V8 is sensitive to what's inside a hot loop: moving one counter out of it saved about a quarter of the time.
2. **Contracts in WebAssembly.** A function whose contracts are checked at runtime stays on JavaScript, so nearly all of `rand`, `stats` and `matrix` gets no WebAssembly speed in the browser (`node tools/compare.js examples/35.sp` lists them). Simple `requires` and `ensures` on numbers could compile as a test that reruns on JavaScript when it fails, the way int overflow already does. The int core of `rand` is proven, so moving it to `std/` as its own module would also free it.
3. **words in WebAssembly (1.2×).** `run` stays on JavaScript because arrays of strings aren't supported there.
4. **Prove more.** Floats and structs can't be verified yet, so three library modules check their contracts at runtime.
5. **Reference counting with reuse** (Perceus) for native code that builds many strings and structs.
6. **More library:** FFT, primes.

## Already settled: don't redo

- **Quicksort against C (1.17×).** Removing *every* check by hand gains only 7%, less than half the gap, and compiler flags don't help. Proving bounds (Pentagons, octagons) can't close it. Details in `docs/algorithms.md`.
- **Running only two rounds at a time** with WebAssembly-sized vectors gained nothing in a native trial. Eight at a time does.

## Known gaps

- Native can't build: untyped code, `<suspends>` functions (`sync`, `race`, `spawn`), closures, `open`. It says why, and `sprout run` still works.
- An `ensures` that uses `old(...)`, `forall` or `exists` blocks a native build until it's proven.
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
