# Handoff

Written 23 December 2026. Read [CLAUDE.md](CLAUDE.md) first for how things work; this is where they stand.

- **Version:** 0.5.0, on `main`. All 278 checks in `tests/run.js` pass, and every random tester was clean when last run.
- **Playground artifact:** https://claude.ai/artifact/CiPispq2skQmwL51K8z6TF (private to Blake; matches `playground/index.html` as of this handoff)
- **Town page artifact:** https://claude.ai/artifact/NGmxv8D8Yt1uhyowCFuGpz (private to Blake; built from `examples/web/`)

## Speed today

Milliseconds for the whole command, best of 25 (`docs/benchmarks.md`), Node's start of 15 ms included in the last two columns. Machines differ, so compare across a row, not with old tables:

| Program | Native | C | WebAssembly | Hand-written JavaScript |
|---|---:|---:|---:|---:|
| fib | 5 | 6 | 27 | 35 |
| sieve | 22 | 94 | 47 | 148 |
| mandelbrot | 39 | 119 | 120 | 148 |
| nbody | 87 | 106 | 114 | 168 |
| quicksort | 108 | 236 | 183 | 533 |
| sort | 44 | 371 | 81 | 1,424 |
| words | 70 | 103 | 135 | 179 |

## Done most recently

- **The browser columns used to be 10 to 35 ms too good.** They were timed inside Node as (compile and run) minus (compile), but the first compile is slow and the second quick, so part of the run was taken off with it. `benchmarks/run.py` now writes each program out as one JavaScript file and times `node file.js`, like every other language. Statements from before 23 December 2026 that the web version beats C or Rust on `nbody` and `mandelbrot` came from that mistake.
- **Flags kept as bits** (`planPacked`, `planFill`, `planOver` in `src/lanes.js`, `examples/flags.sp`, `tests/bits_fuzz.js`): a list of bools that one function makes for itself, with a loop that crosses out every so-manieth one, is kept 64 to a word. `sieve` went from 81 to 22 ms natively and from 114 to 46 on the web. The list is written out as an ordinary one when the function gives it back. About 66 of its conditions were broken on purpose: every one that can give a wrong answer is noticed. Not done: such lists handed to another function, kept in a struct, or made at the top of a program.
- **Quicksort's inner loop, 64 places at a time** (`planSplit`, `tests/split_fuzz.js`): the answers of 64 comparisons are noted without guessing, and the list ends up exactly as the loop as written leaves it. 202 to 107 ms natively, 294 to 182 on the web.
- **In the browser, Sprout now beats Blood on all seven programs** (`docs/benchmarks.md`). Two pieces of work, each checked by breaking its conditions on purpose:
  - *Strings and maps live in WebAssembly's own memory* (`src/text.js`, `examples/text_memory.sp`, `tests/text_fuzz.js`). Memory made in one round of a loop is given back at its end (`givesBack` in `src/wasm.js`) when nothing older could still point to it. Long joins are only put together when someone reads them. Lists and structs with strings can now stay in memory in a `--web` build. Maps can only be a function's own variables there; maps handed over or kept in lists stay on JavaScript, as does a function that passes strings to one that isn't compiled.
  - *Float loops over lists do two rounds at a time* (`planPairs` in `src/lanes.js`, `examples/two_rounds.sp`, `tests/pairs_fuzz.js`), and what stays the same is read once. A 200 by 200 matrix multiply is about 2.5 times as fast as before, a blur 3.6 times, `nbody` a fifth faster. An odd round goes first, so that the pairs fall on the same places for every `i`: without that, one processor (Xeon at 2.3 GHz) kept `nbody` behind Blood. Check speed claims on more than one machine. Not done: `if` inside such a loop, lists of ints, and `while` loops.
- Fixed on the way: undoing a removal from a map moved the key to the end (JavaScript), or never finished if the map was being walked; `for k in m` natively missed keys added during the walk.

- **Speed against Julia, Blood, Rust and C** is what Blake wants first: Sprout should lead on every benchmark. Six changes, each checked by breaking its conditions on purpose (`examples/fast_loops.sp`, `tests/scan_fuzz.js`, `tests/sort.js`):
  - *Looking for a place in a list* (`while a[i] < p { i += 1 }`, `planScan` in `src/lanes.js`): four places are tested at once, eight with vectors when searches are long. Quicksort now beats C.
  - *Something big for each flag that's on* (`if on[i] { ...a loop or call... }`, `planSkip`): eight flags that are off are passed over with one test.
  - *Sorting numbers*: 4 bytes each when they lie within 2^32 of each other, shared out by the top 8 bits so each share fits the cache, then 12 bits at a time (`RADIX` in `src/llvm.js`, `$wa.narrow` in `src/wasm.js`).
  - *Small inner loops over lists* get a copy without vectors for under 16 rounds (`smallNest`). LLVM's vectors read back what had just been written one number at a time, and the processor makes that wait: nbody lost 15-20% to it.
  - *Short strings* come from a list of free blocks, their hash takes eight bytes at a time, and `str(0)` to `str(255)` are made once.
  - Blocks of 4 MB and up ask the system for big pages.
- **In the browser, `sort` and `fib` now beat Blood** (71 ms against 83, 8 against 15). Long lists of ints are sorted inside WebAssembly (`sortints` in `src/wasm.js`), and a short function that calls itself gets one copy of itself in place of each call (`inPlace`, `examples/self_calls.sp`).
- Fixed: `if let u = f(x)` where `f` gives nothing crashed the native build.
- **Built web files hold only what the program uses** (`src/shrink.js`, `pack` in `src/wasm.js`): the smallest `--web` module went from 15.4 to 1.8 KB zipped, a small page from 11 to 5.5, the town module from 211 to 162. The compiled part is written as characters, not base64, which zips up to a fifth smaller and makes the file itself up to 15% bigger.
- **Fixed: a failed call into a `--web` build or `Sprout.open` left its changes to a map behind.** `tests/shrink.js` checks it.
- **Web pages written in Sprout** (`std/checked/page.sp`, `src/page.js`, [docs/pages.md](docs/pages.md)): `while page.next() { ... }` describes the page each turn, and only what differs is changed. `sprout build app.sp --page` makes one HTML file. The playground shows it live as you type, in a sandboxed frame (`preview` in `V.webPage`). It covers elements, inputs, keys, fetching and 2D drawing. `tests/page.js` runs 35 checks in Chromium. Not there yet: a preview in the playground, WebGPU, sound, storage, addresses within a page, and pages in more than one `.sp` file haven't been tried.
- **Compared with Blood 0.0.19** (`benchmarks/blood.py`, `docs/benchmarks.md`). Its compiler is public now, but nothing in its repository is `navcat.blood`. Its installer needs `--version 0.0.19` where GitHub's API is blocked, and its WebAssembly output needs clang 20, though its README says 16.
- **Sorting is about 2.5 times faster in WebAssembly** (`$wa.radix` in `src/wasm.js`): 3 million numbers went from 350 to 125-140 ms. Blood takes 75.
- **A library function used only inside `fn() { ... }` was left out of the program**, which then stopped (`examples/53.sp`).
- **Functions handed over are now checked** (`fnFits` in `src/checker.js`, `examples/54.sp`): argument count, types, result and effects. Before, a function that fails, waits or prints could go where one that doesn't was expected.
- A tester that calls WebAssembly should pass `wasm: 'always'`; otherwise calls that copy a lot move to JavaScript, depending on the time they take, and nothing is tested.
- **A VS Code extension** (`editors/vscode/`, packed by `python3 tools/vscode.py` into `sprout.vsix`). It has no dependencies: `extension.js` is its own small client for `sprout lsp`, and the whole compiler is inside, run by VS Code's own Node. Tried in a real VS Code 1.105 in the browser (`code-server` from npm; `kerberos` won't build here, so install with `--ignore-scripts` and rebuild only `argon2`, `node-pty`, `@vscode/spdlog` and `@parcel/watcher`). The desktop app hasn't been tried. It isn't in the marketplace: that needs Blake's account, and a `publisher` name in `package.json` to match.
- **Long loops inside loops are fast from their first run in WebAssembly** (`chunkedLoop`, `mayBeLong` and `warm` in `src/wasm.js`, `examples/long_inner.sp`, `tests/stress.js`). Only the outer loop used to move to its outlined copy, between its own rounds: `sieve`'s first two rounds are 17 million inner ones, all slow. Now an inner loop has a copy too. A `for`, or a `while` that climbs to a limit, is asked how long it is before it starts; asking every round made small matrices 17% slower. While the inner copy runs, `warm` gets V8 to optimize the outer one, by calling it some thousands of times with nothing to do. A copy now takes only the variables it uses, so the modules got smaller. Not done: a short `while` nobody can size beforehand stays as it was.
- **A language server**, `sprout lsp` ([docs/editors.md](docs/editors.md)): `src/editor.js` knows the answers, `src/lsp.js` speaks the protocol. Names are looked up in the plain parse, so it works in code with mistakes in it; types come from the checker (`checkOnly`). `rename` is done on a copy first, and refused if any name would then mean something else. Checked in Neovim 0.9.5; mistakes appear in about 0.1 s for the 1,639 lines of `navmesh.sp`. Every edit checks the whole file again, which is the thing to improve if that becomes slow.
- `comptime f()` had no step limit, so an endless loop hung the compiler. It now stops after 50 million steps, like `comptime { }`.
- **Conditions count as proof that an index is in range** (`src/fastloops.js`, `examples/52.sp`). `if x > 0 { g[i - 1] }` used to make the whole loop nest keep all its checks. Now the range analysis learns from `if`, `else`, `&&`, `||` and `!`, for comparisons between ints. A 400 by 400 grid spreading heat went from 172 to 93 ms natively and 221 to 163 in WebAssembly; a game-of-life step from 64 to 43 and 198 to 163. C takes 41 ms on the heat grid, but 99 with overflow checks (`-ftrapv`), the same as Sprout. The other benchmarks are the same. Remember that a condition that *fails* takes the `else` too, so then the `else` learns nothing.
- `tests/fastloops_fuzz.js` makes guarded indexes too, and has a small program for each new condition. The first sabotage run showed a third of them weren't tested.
- Fixed wrong answers in WebAssembly for ints written past 2^53: `9007199254740993 % 10` gave 4 there with the literal rounded, and a literal near 2^63 made the whole module invalid, so the program ran on JavaScript without saying so. Functions with such a literal now stay on JavaScript.
- **Every file has its own types** (`src/names.js`, `examples/51.sp`). Your `struct Line` no longer clashes with `stats.Line`, and `stats.Line` can be written wherever a type can: parameters, `stats.Line { ... }`, `shapes.Kind.Big(3)`, `match`. A plain `NavMesh` still finds the imported one if only one module has it; if two do, the error asks which. Where names are shared, the module's type is renamed `Line$stats` before anything else runs, so the backends didn't have to change, and everything printed shows the plain name. Each condition was broken on purpose and a test notices.
- `sprout verify` finds modules beside the file, as `run` does, and the linter knows that naming a module's type is using the module.
- **Native map building is a third faster** (`src/llvm.js`, `examples/50.sp`): 102 to 66 ms, now slightly ahead of WebAssembly (71). None of it was the map maths. An argument is no longer given its own reference when the arguments after it can't free anything (`onlyComputes`), nor is a struct parameter nobody changes; a condition that only calls functions that write nothing needs no undo record (`writesNothing`); and small structs come from lists of free blocks instead of `malloc` (`sprout_pool`), which makes a program full of small structs more than twice as fast. Builds for valgrind pass `check: true` to `buildNative`, which turns those lists off: with them on, valgrind can't see a struct used after it's freed.
- **WebAssembly got faster** (`src/wasm.js`, `examples/47.sp`, `examples/48.sp`): building a 60 by 60 map went from about 107 to 73 ms, 200 people walking from 1.93 to 1.47 ms a step, `sieve` is 30% and `quicksort` 10% faster; `nbody`, `mandelbrot` and `fib` are the same. Four changes: V8 is told that the call that fails never returns (one byte, 12% on its own); short functions are put in place of their calls (`smallFn`, `inPlace`); indexes and comparisons use exact 64-bit arithmetic with no range check (`exact`, `most`); `push` has a short path for when there's room.
- **Undoing whole lists** in WebAssembly is one block copy (`logall`, `BLOCK`), not a record per number, and is used far more often: a call that moves 20,000 kept objects went from 10.7 to 1.2 ms. Blake asked how Sprout compares with three.js, which is how it was found: for the per-frame number work (positions into matrices, then what's in view), with identical results, three.js 0.188 takes 3.5 to 4 and 1.7 ms, Sprout 1.2 and 0.3. three.js does far more than Sprout's small renderer.
- **The prover handles maps and strings** (`strFacts`, `keyRead` and `keyWrite` in `src/verify.js`; `examples/verify/maps.sp`). A string is a number to the solver, and each literal has its own. Every new rule was broken on purpose and a test notices each one that could make a false proof. The `else` of `if let` now also knows that the value was missing.
- **The prover handles floats and structs** (`src/floatfacts.js`, and struct values in `src/verify.js`), also `inout`, lists of anything it knows, `sort`, and strings that only get joined or printed. `rand` and `stats` now prove completely and moved to `std/`. Proving `stats` showed that `histogram` could stop the program when `hi - lo` was too large for a float; its `requires` now rules that out.
- A counterexample with floats is worked out with real float arithmetic before it's shown (`V.breakFloats`).
- While there, fixed six ways the prover could claim something false (`examples/verify/traps.sp`): `old(xs)[i]` and `len(old(xs))` read the list as it is now, so a function that changed a list could be "proven" not to; a skipped `let` or `print` it didn't understand, facts learned in one side of an `if` expression used in the other, writes made inside `&&` or `or`, the order of an indexed assignment, and a loop whose list is resized under another name.
- `tests/prover_fuzz.js` checks every float fact on random numbers, and runs what the prover claims about random programs.
- **Sixteen more languages** in the comparison (`benchmarks/more/`, `benchmarks/bugs/more/`): the rest of the 20 most used, and a few others.
- **Structs and whole numbers got cheaper** everywhere: a struct that's never changed isn't copied. Building a 60 by 60 map went from about 200 to 118 ms in WebAssembly and from 600 to 110 natively, measured side by side.
- **Walking maps and crowds**, asked for by Blake after seeing Blood's `navcat.blood` (no source for it could be found). `std/checked/navmesh.sp` and `std/checked/crowd.sp` follow Recast and Detour. Compared with navcat (JavaScript): the same polygons on 400 random levels, and the same routes on 1,800 random trips. A 60 by 60 level took about 168 ms in WebAssembly then (118 now), navcat 160, Recast's C++ in WebAssembly 40. One step of a 400-person crowd takes about 7 ms, navcat 11.
- **Data can stay in WebAssembly between calls** (`src/live.js`: `Sprout.open`, `sprout build --web`). `examples/web/` is a page made with it: town, map, crowd and a small WebGPU renderer, with a plain canvas where there's no WebGPU.
- In headless Chromium a WebGPU canvas is lost at once unless it's started with `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader --enable-features=Vulkan --use-vulkan=swiftshader --use-angle=vulkan`. Even then screenshots can come out white; read the texture back.
- WebAssembly no longer records writes to memory made since the current `try` or failing call began: undoing drops that memory anyway. Building a map got 4 times faster. Each condition was broken on purpose and a tester caught it.
- **A branch that leaves gives no value:** `let x = if a { 1 } else { return 9 }` is now an int. Before, it was untyped: slow on the web and refused by native (`examples/44.sp`).
- Fixed: native refused `[[], []]` where a `[[int]]` was wanted.
- Fixed: ints and floats now mean the same on every backend, such as an int stored where a float is wanted, or a float too big to become an int (`examples/42.sp`, `tests/numbers_fuzz.js`).
- **Maps are faster on JavaScript:** `m[k] or d`, `if let v = m[k]` and `m[k] = v` on typed maps are now direct lookups, without exceptions. `words` went from 258 to 209 ms side by side (hand-written JavaScript: 197), and a counting loop from 200 to 138.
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

0. **What still beats Sprout** (`docs/benchmarks.md`, all on one machine, 23 December 2026). Natively: Fortran on `fib`, 4 ms against 5. As WebAssembly, with Node's 15 ms start counted: compiled languages on `fib` (it can't win: Node alone takes longer than they do), `nbody` (114 ms against Fortran's 92 and C's 106), `sort` (81 against Rust's 69) and `words` (135 against Go's 95), and `mandelbrot` is level with C. Blake wants all of them closed: `words` is next (joining and hashing short text without loops), then `nbody`, `sort` and `mandelbrot`, then more levels of `fib` inside itself, natively too.
0. **More of the page library:** storage, then WebGPU. After that: a debugger, and the package commands.
0. **Where Blood is ahead:** its smallest web program is smaller (1.3 KB against 1.9), and its property tests with shrinking are worth having.
1. **Prove more.** `matrix`, `navmesh` and `crowd` still check their contracts as they run. `sprout verify --all` on any of them doesn't finish in 50 seconds: `matrix` is all `i * n + j` indexes, which need a better way to bound products. Enums, globals and `for &x in xs` can't be verified yet, and nothing is known about the size of a rounding error.
2. **Reference counting with reuse** (Perceus) for native code that builds many strings and structs.
3. **More library:** FFT, primes.
4. **Maps everywhere in WebAssembly's memory:** as parameters, results, and inside lists and structs. Hand-written C for `words` is still about 20% faster than Sprout there.

## Already settled: don't redo

- **Taking checks out of quicksort.** Removing *every* check by hand gains only 7%. What closed the gap with C was testing several places at once (`planScan`), then sharing out 64 at a time (`planSplit`).
- **Remembering the results of repeated calls** to make `fib` look fast. It would change what's measured, not how fast calls are.
- **Running only two rounds at a time** with WebAssembly-sized vectors gained nothing in a native trial. Eight at a time does.

- **Storing ints in 4 bytes instead of 8** in lists. In a C trial of the map's hottest loops it gained 0 to 20% on the ones that walk big lists, so a few percent of the whole, for a check on every write.

## Known gaps

- Two modules can't both be used when they have the same *module* name, and importing under another name (`import x as y`) doesn't exist.
- Passing an object from JavaScript to `Sprout.load` functions (not `Sprout.open`): where two files share a type name, a library type's `$s` is `Point$shapes` there.
- **Map building is still slower than Recast's C++**: native 66 ms and WebAssembly 71 ms against about 40 (Recast's number is from an earlier session; its package crashed on the last try). navcat takes about 150. Left to try: returning small structs without making them in memory. Counting references to lists that are swapped between variables is about 5% of native time.
- When `requires`, `ensures` or `decreases` doesn't hold, native says which and where, but leaves out the values JavaScript adds (`with measure = 49, before = 1`).
- Structs are passed to WebAssembly functions field by field, so programs with big structs compile large: the town module is about 780 KB (162 KB zipped).
- With `Sprout.open`, a contract that breaks or an int past 2^53 stops the call without saying which line; `Sprout.load` does say.
- Native can't build: untyped code, `<suspends>` functions (`sync`, `race`, `spawn`), closures, `open`. It says why, and `sprout run` still works.
- A contract that uses `old(...)`, `forall`, `exists` or reads an array blocks a native build until it's proven. WebAssembly now runs them, so the same could be done natively.
- `stats.quantile` and `stats.median` now run in WebAssembly but took the same time as on JavaScript when last measured; the sort is nearly all of it, and it has since got faster.
- A call that passes `&ps[i]` along with a list that could hold the same struct stays on JavaScript, and so does a `for &x in ps` that replaces elements of `ps`'s type.
- `old(xs[i])` inside a `forall` keeps a function on JavaScript.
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
