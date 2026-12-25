# Handoff

Written 25 December 2026. Read [CLAUDE.md](CLAUDE.md) first for how things work; this is where they stand.

- **Version:** 0.5.0, on `main`. All 433 checks in `tests/run.js` pass, and every random tester was clean when last run.
- **Playground artifact:** https://claude.ai/artifact/CiPispq2skQmwL51K8z6TF (private to Blake; matches `playground/index.html` as of this handoff)
- **Town page artifact:** https://claude.ai/artifact/NGmxv8D8Yt1uhyowCFuGpz (private to Blake; built from `examples/web/`)

## Speed today

Milliseconds for the whole command, the best of many runs (`docs/benchmarks.md`), Node's start of 20 ms included in the WebAssembly column. *Best other* is the fastest of the 23 other languages. Machines differ, so compare across a row, not with old tables:

| Program | Native | WebAssembly | C | Best other |
|---|---:|---:|---:|---|
| fib | 3 | 28 | 8 | 6 (Fortran) |
| sieve | 29 | 55 | 119 | 117 (Rust) |
| mandelbrot | 38 | 77 | 144 | 141 (Rust) |
| nbody | 66 | 98 | 125 | 112 (Fortran) |
| quicksort | 130 | 212 | 281 | 281 (C) |
| sort | 52 | 85 | 466 | 89 (Rust) |
| words | 31 | 81 | 133 | 118 (C++) |

## Newest: whole numbers side by side

- **A loop whose rounds each go on until their number is done** (halve it or triple it and add one, until it's 1; how many digits; a small interpreter) does eight
  rounds side by side natively, also through a function call (`planLanes` in `src/lanes.js`, `wideLoop` in `src/llvm.js`, `tests/chains_fuzz.js`). A round that's done waits for
  the others, so it keeps count of whether that pays, and goes on one by one if it doesn't. `collatz` 402 to 158 ms, where C takes 344.
- **Where only the low 32 bits of a sum matter, 32 bits are worked out**, and turning bits round is one instruction (`low` and `turned` in both backends,
  `examples/turning_bits.sp`, `tests/low_fuzz.js`). `wrap_add` and its sisters work in WebAssembly too. `hash` 41 to 37 ms natively, as C, and 109 to 78 on the web.
- **Less asking natively:** a function that nobody calls inside a `try` doesn't ask whether its writes must be noted, how long a list parameter is and where it lies is read once per
  call, and what's handed over in front of a `&struct` isn't counted twice. `queens`, `machine` and `records` are level with C or a little ahead now.

Bugs found on the way, all fixed. The first four had been in `main`:

- **A loop that never ends wasn't noticed when several rounds ran side by side:** natively it went on for ever, and in the browser too if half of them were stuck.
- **On the web, a result that lies beyond 2 GB of memory came back wrong**, without a word. `HIGH=1 node tests/stress.js TESTER` puts everything there.
- Writing a number beyond 2^53 into bytes stopped programs in JavaScript (`examples/bytes_keep_low_bits.sp`).
- Natively, `text(bytes)` kept the mark that some files start with to say that they're UTF-8; JavaScript leaves it out (`examples/bytes_that_are_no_text.sp`).
- While this was built: loops with large products were slower side by side than one by one, so those stay as they were.

## Before that: the README

Blake asked for a full overhaul. [README.md](README.md) is new from top to bottom, short enough for a phone. [docs/guide.md](docs/guide.md) is new too: the
language in ten minutes, and every built-in function. `tests/readme.js` runs all the code in them and in the rest of `docs/`, compares what's printed with the
comments beside it, checks what `sprout check` and `sprout verify` are said to answer, and follows every link. The chart and the sentences about speed are written
by `tools/readme_numbers.py` from the benchmarks' results: run it after them, and never change those numbers by hand. `.gitattributes` makes GitHub colour `.sp`
files (as Nim, which fits best) and leaves the built playground out when it works out what this repository is written in: it said HTML.

## Earlier still: other kinds of programs

Seven programs say little about the eighth, so Blake asked for two things ("Do both"): faster native `words` and `sort`, and finding the
kinds of programs where other languages are still ahead. Sixteen more were written in Sprout, C, Rust and JavaScript (`benchmarks/kinds/`, run
by `python3 benchmarks/kinds/run.py`). At first native Sprout was behind the faster of C and Rust on all sixteen. Now, in milliseconds, best of
11 runs taking turns:

| Program | Native | C | Rust | Web | Plain JavaScript |
|---|---:|---:|---:|---:|---:|
| life | 23 | 139 | 158 | 77 | 379 |
| collatz | 158 | 355 | 350 | 482 | 3313 |
| ssort | 32 | 106 | 69 | 81 | 232 |
| matmul | 18 | 42 | 40 | 54 | 242 |
| trees | 84 | 168 | 156 | 84 | 205 |
| edit | 59 | 150 | 96 | 186 | 335 |
| search | 120 | 184 | 181 | 159 | 361 |
| heap | 40 | 49 | 49 | 100 | 130 |
| rays | 23 | 30 | 28 | 68 | 92 |
| machine | 48 | 54 | 58 | 181 | 243 |
| table | 45 | 58 | 49 | 177 | 282 |
| flips | 194 | 204 | 229 | 301 | 354 |
| fsort | 80 | 334 | 80 | 228 | 250 |
| hash | 38 | 37 | 39 | 82 | 113 |
| records | 49 | 47 | 74 | 143 | 371 |
| queens | 12 | 12 | 11 | 43 | 44 |

What that took. Every rule below was broken on purpose, one at a time, to see that a tester notices:

- **Small structs are plain numbers side by side** natively (`src/flat.js`, `examples/side_by_side.sp`, `tests/structs_fuzz.js`): in
  registers, or in a list one after the other, with no memory of their own. `rays` 503 to 19 ms, `search` 924 to 98.
- **A `try` costs next to nothing when there's nothing to put back**, natively and on the web (`src/undo.js`, `src/places.js`,
  `tests/places_fuzz.js`): what a failure must undo, and which places in lists are always there, is worked out while compiling. `matmul`
  950 to 32 ms, `flips` 2,678 to 167.
- **Native text is built 16 bytes at a time**, in memory from our own lists of free blocks, and put together, counted in maps and split right
  where it's needed, without steps in between (`tests/texts_native.js` calls these functions from C). `words` 72 to 26 ms, `table` 173 to 37,
  sorting texts 121 to 24.
- **An `if` that only picks a number is no longer guessed at** (`planPick` in `src/ranges.js`, `examples/either_side.sp`,
  `tests/pick_fuzz.js`): both sides are worked out and one is taken, if their sums can't overflow. `collatz` 494 to 244 ms.
- **Loops over whole numbers do thousands of rounds without checking each sum** (`src/stretch.js`, `src/vectors.js`,
  `examples/many_numbers.sp`, `tests/stretch_fuzz.js`): the numbers are looked at along the way, and if one was too large the stretch
  counts for nothing and the loop as written does those rounds. That's how clang gets to do eight at a time, and the browser two.
- **Loops that ask in every round whether they're at the edge of a row** are taken apart into the edges and the middle
  (`src/middle.js`, `examples/rows.sp`, `tests/middle_fuzz.js`). With the step above, `life` 145 to 23 ms.
- **Natively, code outside functions is as fast as inside one** (`V.withOwn` in `src/llvm.js`, `examples/outside.sp`): what no function mentions
  is a variable of its own to it. A grid changed inside a `try` 74 to 22 ms, a sieve 232 to 108. `TOP=1 node tests/stress.js TESTER` runs any
  tester with its functions' code moved outside them.
- **Natively the compiler knows how large the numbers in lists, maps, fields, enum values and parameters can get** (`V.ranges(prog, true)` in
  `src/ranges.js`, `examples/travelling_numbers.sp`, `tests/whole_fuzz.js`): from everything the whole program ever puts there, with lists that
  may be the same one taken together. A sum that's known to fit needs no check. For this, functions that nobody calls aren't built. And clang no
  longer pairs up separate sums in programs with few floats: that made code that mixes bits, like `hash`, a third slower.
- **On the web, `split`, `join`, `replace`, `repeat`, `lower`, `upper`, `to_int`, `to_float` and sorting texts work in WebAssembly's own memory**
  (`LONGER` in `src/text.js`, written in the small language of `src/low.js`; `ONLY=parts` and `ONLY=sorting` of `tests/texts.js`). They went through
  JavaScript, one text at a time. `table` 612 to 148 ms and `ssort` 392 to 63, where plain JavaScript takes 254 and 197.
- **Rows that are added to again and again, as when matrices are multiplied** (`src/rows.js`, `examples/rows_and_picks.sp`, `tests/rows_fuzz.js`): four
  rounds of both loops around the row in one go natively, two rows and four rounds on the web. `matmul` 44 to 17 ms, where C
  takes 39, and 80 to 52 on the web.
- **Which of two elements is smaller is a coin toss too** (which child in a heap): `planPick` takes it without a jump where this round gave the variable a
  value already (`freshOnes`), and needs no test when the condition has worked out the same sum. `heap` 51 to 42 ms. clang takes such a pick apart into jumps
  again if both halves of an `&&` decide it, or if there are two copies of it: so the first half jumps, and only the second decides.
- **Natively the program's functions are its own** (`internal`), so clang sees what they're called with. `flips` 193 to 185 ms: enough
  to pass C, not by much.
- **On the web, enums that hold themselves (trees, linked lists) live in WebAssembly's own memory** (`boxed` in `src/wasm.js`, `examples/trees_and_rows.sp`,
  `tests/trees_fuzz.js`): `trees` 303 to 71 ms, where plain JavaScript takes 182.
  And **loops there clean up after themselves** (`src/tidy.js`): putting a million numbers into a tree, one by one, needs 77 MB instead of 365, Node's own included.
  Not cleaned up yet: what a loop puts into lists or maps from before the loop, and what a function that calls itself leaves behind.
- **Text that grows is no longer copied at every step** (`examples/growing_text.sp`, `tests/grow_fuzz.js`): behind a variable it already
  wasn't; now also in a list, struct, map, global or `arena`, inside a `try`, and after somebody looked at it. Growing one to 200,000 letters
  takes a few thousandths of a second where it took half a second and up to gigabytes. On the web too: a long text there points into a
  block with room behind it, and the shorter ones it grew from keep theirs.
- **Things are let go as soon as nobody uses them any more**, in every round of a loop, and texts and enum values inside a `try` too.
- **Small linked pieces are made, copied and let go of by code of their own** for each type (`src/boxes.js`, `examples/long_rows.sp`), and
  **variables that only look at what somebody else has aren't counted** (`src/lent.js`, `examples/only_looking.sp`, `tests/lent_fuzz.js`).
  `trees` 464 to 66 ms, `machine` 120 to 44.
- **A `try` whose places can be tested beforehand runs without notes for undoing** (`planTry` in `src/fastloops.js`, `examples/tested_first.sp`),
  natively and on the web. `heap` 108 to 47 ms, 136 to 88 on the web.
- **One rule for structs that change while they're being used**, the same everywhere ("A struct is a value, `&place` is a place" in CLAUDE.md).
- **`tools/reduce.js`** makes a failing program smaller by itself.

Bugs found on the way, all fixed. All had been in `main`:

- A `try` that went on for long remembered every single write, and kept every list and struct that was let go of in it: it ran out of memory after some
  millions of rounds, natively as well as in JavaScript and in the browser (`examples/long_try.sp`, `tests/notes.js`, `tests/notes_native.js`).
- **A program could read or write past the end of a list, or get wrong numbers**, natively and on the web, if it looked at a list's length or
  used its places after a struct was written out with a `push` or `pop` in it (`P { a: pop(xs), b: xs[1] }`). The checker kept the values of a
  struct literal twice, so what the compiler knew about the list's length was off by that one (`examples/in_the_middle.sp`).
- On the web, a program stopped ("Cannot convert a BigInt value to a number") when `to_int` read a number beyond 2^53, or a map held one. And `to_int`
  of a number that doesn't fit in 64 bits wrapped it round in JavaScript, and gave the largest number natively: now it fails, everywhere. `int` of
  such a text stops the program, as `int` of a float that's too large does (`examples/numbers_in_text.sp`, `examples/numbers_as_values.sp`).
- **On the web, wrong numbers were put back when a long `try` with small ones inside it failed** (from 65,536 notes on): the notes for undoing need more
  room then, and got it where rounds of the loop had given memory back, while old notes about that memory were still there and wrote into the others.
- **On the web, a text could turn into another one in a `while` loop whose condition changes it** (`while next(&p) { ... }`): what the condition does
  wasn't looked at when deciding whether a round may give back the memory it took. Both are cases in `tests/text_fuzz.js` now.
- Natively, letting go of a long row of pieces that hold each other (a linked list of a few hundred thousand) crashed the program. So did comparing two
  of them with `==`, and in JavaScript that failed from a few thousand pieces on (`examples/trees_and_rows.sp`).
- On the web, after `if let v = f(x) { g(x) or 0 } else { xs[0] = 7 }`, a later failure didn't undo what the `else` wrote.
- Natively, a list made in a `try`, changed in a `try` inside it and again after that, was freed twice when the outer one failed.
- Natively, index code that replaces the list or map it indexes used freed memory, a loop over a list that gets shorter read past its end, and
  one over a list that gets longer stopped early.
- Natively, the `invariant` of a loop over a text or a map was never checked.
- Natively, `if let u = if a { f(x) } else { g(x) }` didn't build when `f` and `g` give nothing back.
- Natively, a program with a function that nobody calls, but which calls one of a module, didn't build; and a C function with an `inout` number
  crashed the program (it's refused now: C can write into bytes).
- Natively, half of a character outside the first 65,536 (half an emoji) was written as bytes that aren't valid text, and was wrong in literals.
- Natively, a program with a function called `failed` couldn't be built. In JavaScript, a struct field called `new` broke when it was written out
  of order, and an enum case called `toString` or `constructor` stopped the compiler (`tests/names.js` now tries 191 names in 14 places). Two
  fields of a struct with the same name weren't refused.
- Natively, reading a long text with accents by position took time that grew with the square of its length.
- Enum values with a NaN in them were equal in one place and not in another.

What's still slow with text, on purpose or for lack of a better idea: two texts that go on from the same one, or growing one while the version from
before is still used, need a real copy; putting text in *front* in a loop copies the whole each time; in an `arena`, copying a struct in each
round keeps every version until the block ends.

## Earlier

- **Everything that was still faster than Sprout on the seven programs** ("Fix them all"), except `fib` in the browser version: Node alone takes
  longer to start than those programs take altogether. Functions that call themselves get copies of themselves in place of calls (`src/calls.js`);
  small lists are kept in registers (`src/small.js`); the smallest and largest value of every whole number is known, so checks that can't fire are left
  out (`src/ranges.js`); short text needs no loops in WebAssembly (`src/text.js`); ints are sorted inside the list itself there; loops that only look
  for something ask about eight or sixteen places at once (`planFind`), and loops in which only every so-manieth round does something go from one such
  round to the next (`planEvery`).
- **`sprout build --js`** writes a program as one JavaScript file with no compiler in it.
- **The browser columns used to be 10 to 35 ms too good.** They were timed inside Node as (compile and run) minus (compile), but the first compile is
  slow and the second quick. `benchmarks/run.py` now writes each program out as one JavaScript file and times `node file.js`.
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
- Builds for valgrind pass `check: true` to `buildNative`, which turns off the lists of free blocks: with them on, valgrind can't see something used after it's freed. So the quick ways that use those lists are tested by the plain build only.
- The C runtime stands in a JavaScript template in `src/llvm.js`: no backticks and no `${` in its comments.
- `tools/check_playground.py` needs Python's Playwright. Node's is enough for `tests/page.js` and `tests/preview.js`.

## Next, in order

1. **Eighteen more kinds of programs.** The 23 in the repository are level with C or ahead of it natively now, so others were tried: checksums, base64, FFT, solving
   equations, knapsack, sets that merge, a hash table by hand, sudoku, spectral norm, shortest paths between all places, blur, counting pieces of DNA, big numbers, merge sort,
   sparse matrices, compression, permutations and splitting text into words. (They aren't in the repository yet: they should go into `benchmarks/kinds/`, with a Rust version each, so that the
   README says where Sprout is behind.) Natively, C is ahead on about ten of them: 1.1 to 1.6 times, and 2.4 to 2.6 on sudoku and DNA. In the browser, plain JavaScript was up to 23 times faster on
   the worst (FFT), because of three things:
   - *A `try` around changes to a list from outside* makes a note for every write in WebAssembly. A list that's remembered whole needs no more notes. Built and being tested; it
     brings FFT, equations and permutations from 10 to 23 times plain JavaScript's time to about its own.
   - *Bytes* keep a function on JavaScript (base64, checksums, compression: 3 to 18 times). They get a place in WebAssembly's memory: built, with a tester of its own, being tested.
   - *A function's own lists and bytes* need no notes at all.

   Natively, most of what's left is the notes for undoing too: remember a list whole sooner, make a note without a call, and test the places a whole function
   needs before it's called, as `planTry` does for a `try`.
2. **On the web:** `slice` and `concat` of lists keep a function on JavaScript, and sorting floats goes through JavaScript. So do enums that hold themselves
   when a function gets them from outside, or gives them back there. Code outside functions never runs as WebAssembly at all, so a long loop there is as slow
   as in plain JavaScript.
3. **Native `sort`** still takes longer than our own web version at the work itself (the Blood table in `docs/benchmarks.md`). Part of it is that a native
   program gets its memory fresh from the system each time; measure that first, then try sorting inside the list itself.
4. **Structs that hold a list or map of themselves** (`struct Node { kids: [Node] }`) aren't native yet: only an enum can. Their description would have no
   end; a letter in it for "look in the box" would do.
5. **More of the page library:** storage, then WebGPU. After that: a debugger, and the package commands.
6. **Where Blood is ahead:** its smallest web program is smaller (1.3 KB against 2.3), its native `words` too (139 KB against 159: leaving out the parts of
   the C runtime that a program doesn't use, when linking, should win that back), and its property tests with shrinking are worth having.
7. **Prove more.** `matrix`, `navmesh` and `crowd` still check their contracts as they run. `sprout verify --all` on any of them doesn't finish in 50 seconds: `matrix` is all `i * n + j` indexes, which need a better way to bound products. Enums, globals and `for &x in xs` can't be verified yet, and nothing is known about the size of a rounding error.
8. **Maps everywhere in WebAssembly's memory:** as parameters, results, and inside lists and structs.
9. **More library:** FFT, primes.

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
