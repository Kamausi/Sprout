# Handoff

Written 22 December 2026. Read [CLAUDE.md](CLAUDE.md) first for how things work; this is where they stand.

- **Version:** 0.5.0, on `main`. All 152 checks in `tests/run.js` pass, and every random tester was clean when last run.
- **Playground artifact:** https://claude.ai/artifact/CiPispq2skQmwL51K8z6TF (private to Blake; matches `playground/index.html` as of this handoff)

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

- WebAssembly checks a loop's array indexes once, before it starts, and then runs an unchecked copy, as native already did. The analysis is shared (`src/fastloops.js`). Even loops that keep their checks no longer reload each array's address and length. nbody runs about 2.7× faster and sieve 2.2×.
- Fixed a native crash: an index named by `if let x = ...` was checked against its value from before the loop, so valid programs could read outside an array (`examples/36.sp`).
- `tests/fastloops_fuzz.js` now covers WebAssembly too, and has one small program for each condition that keeps the unchecked copy safe.
- Float loops run eight rounds side by side, natively and in WebAssembly.
- `rand`, `stats` and `matrix` library modules.
- Floats print with the Schubfach method, about 55× faster than before.
- Several native memory and ordering bugs fixed, with `tests/order_fuzz.js` to keep them fixed.

## Next, in order

1. **Contracts in WebAssembly.** A function whose contracts are checked at runtime stays on JavaScript, so nearly all of `rand`, `stats` and `matrix` gets no WebAssembly speed in the browser (`node tools/compare.js examples/35.sp` lists them). Simple `requires` and `ensures` on numbers could compile as a test that reruns on JavaScript when it fails, the way int overflow already does. The int core of `rand` is proven, so moving it to `std/` as its own module would also free it.
2. **words in WebAssembly (1.2×), now the only one slower than hand-written JavaScript.** `run` stays on JavaScript because arrays of strings aren't supported there.
3. **Prove more.** Floats and structs can't be verified yet, so three library modules check their contracts at runtime.
4. **Reference counting with reuse** (Perceus) for native code that builds many strings and structs.
5. **More library:** FFT, primes.
6. **Loops with one guarded index.** `if x > 0 { g[i - 1] }` makes the whole nest take the checked copy, on both backends, because the analysis ignores the `if`. Common in grid code; the gain isn't measured.

## Already settled: don't redo

- **Quicksort against C (about 1.2×).** Removing *every* check by hand gains only 7%, less than half the gap, and compiler flags don't help. Proving bounds (Pentagons, octagons) can't close it. Details in `docs/algorithms.md`.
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
