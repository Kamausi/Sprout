# Handoff

Written 23 December 2026. Read [CLAUDE.md](CLAUDE.md) first for how things work; this is where they stand.

- **Version:** 0.5.0, on `main`. All 326 checks in `tests/run.js` pass, and every random tester was clean when last run.
- **Playground artifact:** https://claude.ai/artifact/CiPispq2skQmwL51K8z6TF (private to Blake; matches `playground/index.html` as of this handoff)
- **Town page artifact:** https://claude.ai/artifact/NGmxv8D8Yt1uhyowCFuGpz (private to Blake; built from `examples/web/`)

## Speed today

Milliseconds for the whole command, the best of many runs (`docs/benchmarks.md`), Node's start of 17 ms included in the WebAssembly column. *Best other* is the fastest of the 23 other languages. Machines differ, so compare across a row, not with old tables:

| Program | Native | WebAssembly | C | Best other |
|---|---:|---:|---:|---|
| fib | 3 | 22 | 6 | 4 (Fortran) |
| sieve | 23 | 45 | 95 | 94 (Rust) |
| mandelbrot | 32 | 64 | 124 | 124 (C) |
| nbody | 58 | 84 | 111 | 92 (Fortran) |
| quicksort | 106 | 175 | 243 | 239 (C++) |
| sort | 38 | 58 | 384 | 72 (Rust) |
| words | 72 | 62 | 103 | 96 (Go) |

## Newest: everything that was still faster than Sprout

Blake asked for every place where another language was ahead to be closed ("Fix them all"). All are, except `fib` in the browser version: Node alone takes longer to start than those programs take altogether. What it took, each part checked by breaking its conditions on purpose:

- **Functions that call themselves** (`src/calls.js`, `examples/self_calls.sp`, `tests/calls_fuzz.js`): copies of a short one stand in for its calls, as many levels as its arguments count down, and each call first looks whether it would return at once. `fib` 4.7 to 2.5 ms natively. A function without `-> T` that calls itself now gets its result's type too (`LATER` in `src/checker.js`).
- **Short text without loops** in WebAssembly (`src/text.js`, `tests/texts.js`): `words` 138 to 69 ms, then 63 with the parts below.
- **Small lists kept in registers** (`src/small.js`, `tests/small_fuzz.js`): one round of the loop is played through while compiling, with a guess at how long the lists are that's checked before it's used. `nbody` 87 to 58 ms natively, 120 to 86 on the web.
- **Side-by-side loops keep only what matters** (`src/lanes.js`): `mandelbrot` 121 to 64 ms on the web, 38 to 30 natively.
- **How big numbers can get** (`src/ranges.js`, `tests/ranges_fuzz.js`): the smallest and largest value of every whole number, so that overflow checks that can't fire are left out and division picks its cheapest form.
- **Lists of ints are sorted inside the list itself** in WebAssembly, whatever their length. With the ranges and the loops below, `sort` went from 81 to 58 ms.
- **Loops that only look for something** (`planFind`, `examples/looking.sp`, `tests/find_fuzz.js`): after eight rounds as written, eight or sixteen places are asked about at once. And a loop in which only every so-manieth round does something goes from one such round to the next (`planEvery`).
- **`sprout build --js`** writes a program as one JavaScript file with no compiler in it, and printing no longer starts Node's console, which took 3 ms.

Bugs found on the way, all fixed. All had been in `main` until now:

- On the web, a product of two numbers below 2^31 that came out above 2^53 lost its last digits.
- On the web, `f(&p, g(&p))` gave `f` the struct as it was before `g` changed it.
- Natively, a function without `-> T` that gives back two different structs was taken to give the first.
- A function without `-> T` that had a bare `return` and ended with a value made the whole web version fall back to JavaScript, without a word.
- In JavaScript, a long enough program could stop with "Cannot access '$i32' before initialization".
- `x <= y == z`, a yes or no compared with a number, didn't build natively, and gave different answers elsewhere. Comparing things of types that can never be equal is a compile error now.
- A function called at the top of a program before a variable that it uses has its value: JavaScript stopped with a raw error, native went on with 0. Now it's a compile error too.
- `comptime f()` was refused when some other function of the file used a changing variable.

**The browser columns used to be 10 to 35 ms too good.** They were timed inside Node as (compile and run) minus (compile), but the first compile is slow and the second quick. `benchmarks/run.py` now writes each program out as one JavaScript file and times `node file.js`. Statements from before 23 December 2026 that the web version beats C or Rust on `nbody` and `mandelbrot` came from that mistake; now it's true.

## Before that

- **Flags kept as bits** (`planPacked`, `planFill`, `planOver` in `src/lanes.js`, `examples/flags.sp`): a list of bools that one function makes for itself, with a loop that crosses out every so-manieth one, is kept 64 to a word. `sieve` 81 to 22 ms natively, 114 to 46 on the web. Not done: such lists handed to another function, kept in a struct, or made at the top of a program.
- **Quicksort's inner loop, 64 places at a time** (`planSplit`): the answers of 64 comparisons are noted without guessing, and the list ends up exactly as the loop as written leaves it.
- **Strings and maps live in WebAssembly's own memory** (`src/text.js`, `examples/text_memory.sp`). Memory made in one round of a loop is given back at its end (`givesBack` in `src/wasm.js`) when nothing older could still point to it. Long joins are only put together when someone reads them. Maps can only be a function's own variables there; maps handed over or kept in lists stay on JavaScript, as does a function that passes strings to one that isn't compiled.
- **Float loops over lists do two rounds at a time** in WebAssembly (`planPairs`, `examples/two_rounds.sp`). An odd round goes first, so that the pairs fall on the same places for every `i`: without that, one processor (Xeon at 2.3 GHz) kept `nbody` behind Blood. Check speed claims on more than one machine. Not done: `if` inside such a loop, lists of ints, and `while` loops.
- **Native sorting**: 4 bytes each when the numbers lie within 2^32 of each other, shared out by the top 8 bits so each share fits the cache, then 12 bits at a time (`RADIX` in `src/llvm.js`).
- **Long loops inside loops are fast from their first run in WebAssembly** (`chunkedLoop`, `mayBeLong` and `warm` in `src/wasm.js`, `tests/stress.js`): they move to a copy of themselves in a function of its own, called again and again, because V8 only uses its optimized code from a function's next call. Not done: a short `while` nobody can size beforehand stays as it was.
- **Conditions count as proof that an index is in range** (`src/fastloops.js`, `examples/52.sp`). A condition that *fails* takes the `else` too, so then the `else` learns nothing.
- **Built web files hold only what the program uses** (`src/shrink.js`, `pack` in `src/wasm.js`). The compiled part is written as characters, not base64, which zips up to a fifth smaller.
- **Web pages written in Sprout** (`std/checked/page.sp`, `src/page.js`, [docs/pages.md](docs/pages.md)): `while page.next() { ... }` describes the page each turn, and only what differs is changed. `sprout build app.sp --page` makes one HTML file, and the playground shows it live as you type, in a sandboxed frame. Not there yet: WebGPU, sound, storage, addresses within a page; pages in more than one `.sp` file haven't been tried.
- **Data can stay in WebAssembly between calls** (`src/live.js`: `Sprout.open`, `sprout build --web`). `examples/web/` is a page made with it: town, map, crowd and a small WebGPU renderer, with a plain canvas where there's no WebGPU. For the per-frame number work (positions into matrices, then what's in view) three.js 0.188 takes 3.5 to 4 and 1.7 ms, Sprout 1.2 and 0.3, with identical results; three.js does far more than Sprout's small renderer.
- **Walking maps and crowds**, asked for by Blake after seeing Blood's `navcat.blood` (no source for it could be found). `std/checked/navmesh.sp` and `std/checked/crowd.sp` follow Recast and Detour. Compared with navcat (JavaScript): the same polygons on 400 random levels, and the same routes on 1,800 random trips.
- **A language server**, `sprout lsp` ([docs/editors.md](docs/editors.md)), and **a VS Code extension** (`editors/vscode/`, packed by `python3 tools/vscode.py`). Names are looked up in the plain parse, so it works in code with mistakes in it. `rename` is done on a copy first, and refused if any name would then mean something else. Every edit checks the whole file again, which is the thing to improve if that becomes slow. Tried in a real VS Code 1.105 in the browser, not in the desktop app. It isn't in the marketplace: that needs Blake's account, and a `publisher` name in `package.json` to match.
- **Every file has its own types** (`src/names.js`, `examples/51.sp`).
- **The prover handles maps, strings, floats and structs** (`src/verify.js`, `src/floatfacts.js`). A string is a number to the solver, and each literal has its own. A counterexample with floats is worked out with real float arithmetic before it's shown (`V.breakFloats`). Six ways it could once claim something false are in `examples/verify/traps.sp`.
- **Contracts, calls that fail and are caught, and lists inside other things** all run in WebAssembly, with an undo log that grows when it needs to.

## Worth knowing

- A tester that calls WebAssembly should pass `wasm: 'always'`; otherwise calls that copy a lot move to JavaScript, depending on the time they take, and nothing is tested. And a crash of the WebAssembly generator, or an invalid module, falls back to JavaScript without a word: look at `c.wasm.error`, `c.wasm.skipped` and `wasmStats`.
- V8 doesn't unroll a WebAssembly loop with a call in it: put the call in a loop around it (as `findOpen` in `src/wasm.js` does).
- A tester stopped halfway can leave its last program running: `ps aux --sort=-%cpu | head`.
- Blood's installer needs `--version 0.0.19` where GitHub's API is blocked, and its WebAssembly output needs clang 20, though its README says 16.
- In headless Chromium a WebGPU canvas is lost at once unless it's started with `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader --enable-features=Vulkan --use-vulkan=swiftshader --use-angle=vulkan`. Even then screenshots can come out white; read the texture back.
- To try the extension without a desktop: `code-server` from npm; `kerberos` won't build in the cloud container, so install with `--ignore-scripts` and rebuild only `argon2`, `node-pty`, `@vscode/spdlog` and `@parcel/watcher`.
- Builds for valgrind pass `check: true` to `buildNative`, which turns off the lists of free blocks: with them on, valgrind can't see a struct used after it's freed.
- `tools/check_playground.py` needs Python's Playwright. Node's is enough for `tests/page.js` and `tests/preview.js`.

## Next, in order

1. **Native `words` and `sort` are slower than our own web version at the work itself**: 72 against 40 ms, and 40 against 24 (the Blood table in `docs/benchmarks.md`, whose web columns leave out Node's start). What the web version does and native doesn't yet: short text without loops, a joined text's hash that goes on from that of its start (`src/text.js`), and sorting inside the list itself. Part of it is that a native program gets its memory fresh from the system each time; measure that first.
2. **Look for programs where others are still ahead.** Seven benchmark programs are all led now, `fib` on the web aside; that says little about the eighth. Trees and other linked structures, many small structs, big text, lists of floats sorted, matrices of ints. Known already: native lists of structs take 3 to 4 times as long to build as the web version's, and sorting floats in WebAssembly still goes through JavaScript.
3. **Reference counting with reuse** (Perceus) for native code that builds many strings and structs: probably the answer to the slow lists of structs.
4. **More of the page library:** storage, then WebGPU. After that: a debugger, and the package commands.
5. **Where Blood is ahead:** its smallest web program is smaller (1.3 KB against 2.3), and its property tests with shrinking are worth having.
6. **Prove more.** `matrix`, `navmesh` and `crowd` still check their contracts as they run. `sprout verify --all` on any of them doesn't finish in 50 seconds: `matrix` is all `i * n + j` indexes, which need a better way to bound products. Enums, globals and `for &x in xs` can't be verified yet, and nothing is known about the size of a rounding error.
7. **Maps everywhere in WebAssembly's memory:** as parameters, results, and inside lists and structs.
8. **More library:** FFT, primes.

Smaller ideas for speed, not tried: lists of ints kept in 4 bytes where the ranges show that every value fits (about 5 ms of `sort` on the web); small lists inside structs; a rare hit that doesn't leave the loop (`if xs[i] > limit { count += 1 }`) searched for the same way; result types for functions that give back lists without `-> T`.

## Already settled: don't redo

- **Taking checks out of quicksort.** Removing *every* check by hand gains only 7%. What closed the gap with C was testing several places at once (`planScan`), then sharing out 64 at a time (`planSplit`).
- **Leaving out more overflow checks on the web** by working out more ranges (from conditions, or for parameters from the calls). Taking *every* check out by hand gained 0 to 2% on `quicksort`, `sort`, `sieve`, `words` and `mandelbrot`.
- **Remembering the results of repeated calls**, or working out `fib(32)` while compiling, to make `fib` look fast. It would change what's measured, not how fast calls are.
- **Running only two rounds at a time** with WebAssembly-sized vectors gained nothing in a native trial. Eight at a time does.
- **Storing all ints in 4 bytes instead of 8** in lists. In a C trial of the map's hottest loops it gained 0 to 20% on the ones that walk big lists, so a few percent of the whole, for a check on every write.
- Tried for the work above and dropped, no gain: warming functions up for V8, filling whole cache lines while sharing out a sort, 11 bits at a time there, unrolling by hand, four streams of random numbers side by side, Barrett's division for big constants, eight levels of a function inside itself, ending with `process.exit`.

## Known gaps

- Two modules can't both be used when they have the same *module* name, and importing under another name (`import x as y`) doesn't exist.
- Passing an object from JavaScript to `Sprout.load` functions (not `Sprout.open`): where two files share a type name, a library type's `$s` is `Point$shapes` there.
- **Map building is still slower than Recast's C++**: native 66 ms and WebAssembly 71 ms against about 40 (Recast's number is from an earlier session; its package crashed on the last try). navcat takes about 150. Left to try: returning small structs without making them in memory. Counting references to lists that are swapped between variables is about 5% of native time.
- When `requires`, `ensures` or `decreases` doesn't hold, native says which and where, but leaves out the values JavaScript adds (`with measure = 49, before = 1`).
- Structs are passed to WebAssembly functions field by field, so programs with big structs compile large: the town module is about 780 KB (162 KB zipped).
- With `Sprout.open`, a contract that breaks or an int past 2^53 stops the call without saying which line; `Sprout.load` does say.
- Native can't build: untyped code, `<suspends>` functions (`sync`, `race`, `spawn`), closures, `open`. It says why, and `sprout run` still works.
- A contract that uses `old(...)`, `forall`, `exists` or reads an array blocks a native build until it's proven. WebAssembly now runs them, so the same could be done natively.
- A call that passes `&ps[i]` along with a list that could hold the same struct stays on JavaScript, and so does a `for &x in ps` that replaces elements of `ps`'s type.
- `old(xs[i])` inside a `forall` keeps a function on JavaScript, and so does reading a variable of the top level that changes.
- Not in this repo: the package commands (`sprout add`, test, bench), sources for the bundled packages.
- The Verse comparison (`benchmarks/verse/`) has never been compiled: it needs Fortnite's editor.
- **Unanswered from Blake:** he wanted his starred GitHub repos checked for anything useful. They couldn't be read from the last environment. `gh api user/starred` works if `gh` is signed in as him.
- Blake says Claude Duet has worked on Sprout too, so run `git pull` before starting.

## Setting up

Node 18 or later runs everything except native builds. Those need clang (18 was used). Optional: valgrind; Playwright with Chromium; rustc, go and java for benchmarks.

```
git clone https://github.com/Kamausi/Sprout.git && cd Sprout
node tests/run.js
```
