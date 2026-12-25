# Sprout

A programming language that aims to end the "two-language problem": as quick to write as a scripting language, as fast as C, and provably free of whole classes of bugs. Blake owns it. Current state and what to do next: [HANDOFF.md](HANDOFF.md).

## What Blake wants

- Only the language and its library. No demo games or apps.
- It must run on any device with nothing to install, so the JavaScript and WebAssembly backends matter as much as native.
- Native code should beat C. Say honestly where it doesn't.
- "Continue" means: pick the most valuable next step, build it, test it, push it, report briefly.
- Reports are read on a phone: short, plain words, the result first. No internal names without an explanation.

## How it fits together

One source file goes lexer → parser → names → checker, then to a backend. All backends must print exactly the same thing.

| File | What it does |
|---|---|
| `src/names.js` | Which struct or enum a name means. Where two files share a name, a module's type becomes `Point$shapes` inside the compiler; show users `V.plainName` or `V.fullName` |
| `src/checker.js` | Types and effects; `BUILTINS`; `stuckVars` (finds loops that can't end) |
| `src/jsgen.js` | JavaScript backend. Handles every program, and is the reference for the others (but it has had bugs of its own). Its runtime notes in `$L` what a failure has to put back. In a `try` that goes on for long, `$tidy` throws away the notes that nobody needs, and remembers a list with many of them whole |
| `src/wasm.js` | WebAssembly for typed functions. Unsupported functions stay on JavaScript (`Skip`); an int beyond 2^53, or a contract that doesn't hold, reruns the call on JavaScript (`bail`), which reports it |
| `src/text.js` | Strings and maps in WebAssembly's own memory: their layout, and the functions that work on them: the small ones written out by hand, the longer ones (`LONGER`: splitting, joining, replacing, letters, numbers, sorting) in the small language of `low.js`. A long text is a note of its two halves until somebody reads it, and texts that grew out of each other share one block of letters. `wasm.js` tries each function two ways: with strings in memory, or as JavaScript values |
| `src/low.js` | A small language for functions that work on WebAssembly's memory themselves (numbers, addresses, `if`, `while`), and its compiler. Nothing is checked as they run |
| `src/tidy.js` | Cleans up while a loop goes on in WebAssembly. Memory there is only ever taken from the end, so `tree = insert(tree, x)` leaves the old tree behind in every round. When a loop has taken 16 MB, whatever its variables still lead to moves together, back to where the loop's memory began (`tidyStart` and `tidyRound` in `wasm.js`). A new kind of thing in memory needs a way to move here (`sortOf` in `wasm.js` says what there is), and whatever else keeps an address from one round to the next has to be told to `tidyStart` |
| `src/live.js` | `Sprout.open` and `sprout build --web`: lists, structs and strings that stay in WebAssembly memory between calls, and the clean-up of what's no longer used |
| `src/shrink.js` | Leaves out of a built web file the parts of the runtime the program doesn't use. Reads only JavaScript the compiler wrote. In `live.js`, a line ending in `//@list` (or `any`, `struct`, ...) is kept only for programs with that kind of data |
| `src/page.js`, `std/checked/page.sp` | Web pages written in Sprout (`sprout build --page`): the outside half and the library. `pageHost` is copied as text into every page, so it can use nothing from outside itself |
| `src/llvm.js` | Native backend: LLVM IR, plus the C runtime in `C_RUNTIME`. Unsupported code gives a reason (`no(...)`). In a `try` that goes on for long, `sprout_tx_tidy` does what `$tidy` does in JavaScript, and lets go of what waits. The code outside functions is a function there too, `main`: while native code is made, what no function mentions is a variable of its own (`V.withOwn`) |
| `src/lanes.js` | Which loops can do several rounds at once: loops that work something out by a loop of their own in every round (`planLanes`: eight side by side, with floats in both backends, with whole numbers natively, there also through the function that's called), float loops over lists, two rounds at a time (`planPairs`, WebAssembly only), loops that look for a place in a list (`planScan`), loops that do something big for each flag that's on (`planSkip`), loops that only ask something about every place and leave at the first yes (`planFind`: is it sorted, is it in there), loops of which only every so-manieth round does something (`planEvery`), and quicksort's inner loop, which shares a list out around a value (`planSplit`). Also which lists of flags are kept as bits, 64 to a word (`planPacked`: sieves; `planFill` switches every so-manieth flag). Shared by `llvm.js` and `wasm.js` |
| `src/rows.js` | Loops that add to a whole row again and again, as when two matrices are multiplied (`planRows`): several rounds of the loops around the row in one go, so that the row is read and written once for all of them. Every place still gets the same numbers added in the same order. Written by `rowsAhead` in `llvm.js` (four rows at a time, four rounds each), and by `rowsStart`, `rowsAhead` and `rower` in `wasm.js` (two rows, four rounds, two places at a time) |
| `src/stretch.js` | Loops over whole numbers that can do thousands of rounds without checking every sum (`planStretch`): how large the numbers they read may be for that, which places have to be in their lists, which lists may be the same one, and what happens to each variable (it adds up, or keeps the largest, or a yes). Was a number too large after all, then that stretch counts for nothing, and the loop as written does those rounds. Shared by `llvm.js` and `wasm.js` |
| `src/vectors.js` | Writes such a stretch for WebAssembly, two numbers at a time (natively clang does that by itself): the cheapest way to compare, multiply and divide there, and masks in place of every `if` |
| `src/middle.js` | Loops over a row that ask in every round whether they're at its edge (`if x == 0 { w - 1 } else { x - 1 }`, `(x + 1) % w`, `max(x - 1, 0)`): while the backends are at work, such a loop is up to three loops, `V.withMiddles`: the first rounds, the middle, the last ones, each with the questions answered that have one answer all the way. `iter.says` tells between what the counter lies in such a part, and `edge: true` that it's only a few rounds. JavaScript, the prover and the editor see the loop as written |
| `src/small.js` | Loops over small lists, kept in registers (`planSmall`): guesses how long the lists are, plays one round of the loop through while compiling, and pairs the arithmetic up two by two. Shared by `llvm.js` and `wasm.js`, which check the guess before they use it |
| `src/ranges.js` | How small and how large each whole number can get, from everything the program ever puts in it. `wasm.js` and `llvm.js` leave out overflow checks that can't fire and pick the cheapest way to divide (`divide` in both). Also how large the numbers in a statement may be for all its sums to fit (`planFits`: one quick look in place of a check for each), and which `if`s only pick a number (`planPick`, `sidesOf`): when nobody can guess which side comes, both are worked out and one is taken. A range has to hold at every moment: a new way to give a variable a value needs a line in `visit`. Natively (`V.ranges(prog, true)`) there are ranges for what's in lists, maps, fields and enum values too, and for parameters, because the whole program is known there: lists that may be the same one share a `pot`. A new way to hand a list on, or to put a number somewhere, needs a line in `potOf` or `also`; what isn't understood has to count as anything (`LOST`, `GIVE_UP`) |
| `src/calls.js` | Functions that call themselves: how far each call moves a number down or up, and the part of the function before it calls itself (`first`). `llvm.js` and `wasm.js` put copies of a short function in place of its calls, and `first` where there's no room for another copy |
| `src/places.js` | Which places in lists are always there, because the program looked at them already, or because a loop or an `if` keeps the number below the length. The backends leave out those checks, but never where code runs several rounds at once |
| `src/undo.js` | What a failure has to put back, and which lists only one function can see. A `try` with nothing to put back costs next to nothing. `places.js` and this must know in which order the backends do things: when a place is looked up, what's written before something can still fail |
| `src/lent.js` | Which variables only look at what somebody else has (`let row = grid[i]`, what a `match` or a loop hands out, parameters), and so need no reference of their own in `llvm.js`: nothing may take it from whoever has it while the variable is still used. A new kind of node, or a new way to let go of something, needs a line here (`takes`, `ex`, `st`) |
| `src/flat.js` | Which structs `llvm.js` can keep as plain numbers side by side, in registers or in a list, with no box of their own: small ones with only numbers in them, unless code could put another in the place of one that's being used through a reference. `V.boxStructs = true` turns it off |
| `src/boxes.js` | The other structs, and enum values, each live in a box of their own natively. This writes the code that makes such a box, copies it and lets go of it, for each type apart, so nothing has to be looked up while the program runs. Long rows of pieces that hold each other take no room on the stack |
| `src/fastloops.js` | Which array indexes can be checked once before a loop, so a copy of it runs unchecked; and which `try`s can't fail halfway if a test before them holds, so a copy of them runs that keeps no notes for undoing (`planTry`). Shared by `llvm.js` and `wasm.js` |
| `src/script.js` | `sprout build --js`: a program as one JavaScript file for Node or a page. `outside` (printing and files in Node, also for `sprout run`) is copied as text into it, so it can use nothing from outside itself. Node only, like `native.js` |
| `src/native.js` | Runs clang; caches the compiled runtime in `~/.cache/sprout`. A program with few floats is built without clang's pairing up of separate sums, which slows down code that mixes bits |
| `src/verify.js`, `src/smt.js` | The prover and its solver |
| `src/floatfacts.js` | What the prover knows about floats. Every fact must be true of every float: a false one lets it prove anything |
| `src/editor.js`, `src/lsp.js` | The language server (`sprout lsp`): what an editor asks, and the protocol. Node only, so not in `load.js` or the playground |
| `editors/vscode/` | The VS Code extension; `tools/vscode.py` packs it with the compiler inside. Its version must match the compiler's |
| `src/index.js`, `src/load.js` | The API (`compile`, `run`, `load`, `open`, `webModule`) and the Node loader |
| `std/*.sp` | Library modules that must prove completely: their checks are then dropped |
| `std/checked/*.sp` | Library modules that don't prove completely: contracts are checked as they run |
| `src/stdlib_bundle.js` | `bin`, `csv`, `json`, `zlib` and the official packages. Generated elsewhere: this repo has no separate sources for them |

A new `src/*.js` module must be added in **both** `src/load.js` and `playground/build.py`. No dependencies, no build step, plain JavaScript.

## Rules that keep it correct

- **Order is left to right**: an assignment works out its target and index, then the value, then checks bounds and stores. The value's code may resize or replace the target, so never keep an element's address across it.
- **A struct is a value, `&place` is a place.** Storing a struct copies it; so do `slice`, `concat` and `values` with the structs in a list or map. Structs and enum values are equal if what's in them is (with a NaN in it, one isn't even equal to itself); a list or map is always equal to itself. `f(p, g(&p))`, `print(p, g(&p))` and `p == g(&p)` get `p` as it was when its turn came, whatever `g` does to it. `f(&xs[i], g(xs))` works out `xs` and `i` in their turn, but looks the struct up only when all the other arguments are known, as an assignment looks up what it writes to. During the call the reference stays with that struct, even if another is put in its place. The fields of a struct literal are worked out in the order they're written.
- **Failure undoes.** Inside `try`, `or` or a `<fails>` call, every write to a global, array, map or struct must go through the undo log, and be noted *before* it happens: looking through the notes may remember the whole list as it is at that moment.
- **Native memory is reference counted.** Expression results are borrowed unless marked `own`. Flat structs aren't counted: their numbers are copied. Anything read before a sibling expression that could free it must be held (`markHolds`). What nobody has any more is freed at once, except lists, structs, maps and bytes inside a `try`: they wait until it ends or the notes for undoing are looked through (`sprout_tx_look`: only where everything may be let go of), because notes may point into them. So a note about a field or a byte says which struct or bytes it's in. Notes never point into a text that isn't held, nor into an enum value (nothing in one ever changes), so those don't wait.
- **Ints never wrap silently.** Overflow stops the program with a line number; `wrap_add` and friends wrap on purpose.
- **An optimization may only skip a check it has shown is unnecessary**, and must fall back to the ordinary path when unsure.
- Bool arguments to C need `zeroext`.

## Testing

```
node tests/run.js                 # everything in examples/, proofs, std, the command line (needs clang for native)
node tests/run.js 0 4             # the first of four parts: `0 4`, `1 4`, `2 4` and `3 4` at once take under a minute
node tests/run.js --update        # record new expected output: read the diff before committing it
node tools/compare.js file.sp     # one program on every backend, with valgrind for memory
```

Then the random testers for whatever you touched (each takes `[count] [seed]`):

| Tester | Run it after changing |
|---|---|
| `tests/order_fuzz.js` | assignment, calls, reference counting (`VALGRIND=1` also checks memory) |
| `tests/lanes_fuzz.js` | `planLanes` in `lanes.js`, `wideLoop` in `llvm.js`, or what `wasm.js` does with `ctx.wide` (count 0: only its cases, loops that never end for some of the eight or all of them). `NATIVE=0` and `SPROUT=folder` as below |
| `tests/chains_fuzz.js` | the same for whole numbers natively: `chain`, `opened` or `shifts` in `lanes.js`, `planFits` in `ranges.js`, `wideLoop` or `sideBySide` in `llvm.js` (count 0: only its cases, one for each rule). It complains about a case that isn't done side by side, because that would test nothing (`WHY=1` says which random ones aren't, `ONLY=text` picks cases by name). `SPROUT=folder` as below |
| `tests/low_fuzz.js` | `low` in either backend (what only bit operations look at is worked out in 32 bits), `turned` in `wasm.js` (bits turned round), or `wrap_add`, `wrap_sub` and `wrap_mul` anywhere (count 0: only its cases). `NATIVE=0` and `SPROUT=folder` as below |
| `tests/stretch_fuzz.js` | `stretch.js`, `vectors.js`, `stretches` or `oneOf` in `llvm.js`, or `farPlan`, `farStart` or `farClose` in `wasm.js` (count 0: only its cases; `PART=0/4` to `3/4` share them out, `ONLY='bits\|dividing'` picks some by name, `FIRST=1` stops at the first mistake). It also works out every planned loop with numbers of any size, right up to the limits, and checks whatever the plan says about it. The programs themselves look whether each place that's said to be there in every round is (`stretchDoubt`). `NATIVE=0` and `SPROUT=folder` as below |
| `tests/middle_fuzz.js` | `middle.js`, or anything that uses `iter.says` or `edge` (count 0: only its cases). JavaScript also runs with the loops in parts, and every round checks that the counter lies where its part says. It complains about a case whose loop isn't taken apart, because that would test nothing. `NATIVE=0` and `SPROUT=folder` as below |
| `tests/small_fuzz.js` | `small.js`, `smallAhead` or `smaller` in `wasm.js`, `smallLoop` in `llvm.js`. `NATIVE=0` and `VALGRIND=1` as below; `SPROUT=folder` tests the compiler in another folder |
| `tests/ranges_fuzz.js` | `ranges.js`, `divide` in either backend, `most` or overflow checks in `wasm.js`, or anything that gives a variable a value (count 0: only its cases; `NATIVE=0` and `SPROUT=folder` as above). It also checks every value against its range |
| `tests/whole_fuzz.js` | what `ranges.js` says when it knows the whole program (`also`, `potOf`, `goes`, `goesIn`), or a new way to put something in a list, field, map or enum value (count 0: only its cases, one for each way a number can take, with the range it should get). Numbers travel under several names, and every whole number the program works out is looked at. `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/pick_fuzz.js` | `planPick`, `sidesOf`, `freshOnes` or `dividesWell` in `ranges.js`, `bothSides` in `llvm.js`, `both`, `easy` or `whole` in `wasm.js` (count 0: only its cases). It takes both sides for every `if` (`V.pickAny`), and tries the numbers right at the limits the compiler worked out. `NATIVE=0` and `SPROUT=folder` as above |
| `tests/calls_fuzz.js` | `calls.js`, `placeSelf` or `inPlace` in `wasm.js`, `fnDef` in `llvm.js`, how a struct is handed to a function that a later argument changes (`late` in `wasm.js`), or how a function without `-> T` gets its result type (`LATER` in `checker.js`). `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/pairs_fuzz.js` | `planPairs` in `lanes.js`, `pairRounds` in `wasm.js` |
| `tests/texts.js` | `text.js`, `low.js`, or `join` in `wasm.js`: calls its functions directly, at every length and right up against the end of memory (its five parts, at once: `ONLY=short`, `parts`, `sorting`, `maps`, `long`) |
| `tests/grow_fuzz.js` | text that grows (`s += x` for a variable, field, element or value in a map): `growing`, `grow` or `sprout_str_grow` in `llvm.js`, joining in `text.js`, or when `llvm.js` lets go of what's no longer used. It also checks that a text of 200,000 letters made one by one takes no time (`ONLY=long`; count 0: only that and its cases). `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/texts_native.js` | the text, number, map or sorting part of `C_RUNTIME` in `llvm.js`: calls its functions directly from C, against what JavaScript makes of the same texts (`VALGRIND=1` as above, `ONLY=split,map` tests only those) |
| `tests/text_fuzz.js` | `text.js`, or strings, maps or giving memory back in `wasm.js`; joining, cutting, looking up or letting go of text in `llvm.js` (count 0: only its cases, one for each rule that random programs hardly ever need; it complains about a case that doesn't run in WebAssembly's memory). `STRESS=1` puts joining off nearly every time; `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/scan_fuzz.js` | `planScan` or `planSkip` in `lanes.js`, `scanAhead` or `skipAhead` in either backend (`NATIVE=0` runs only WebAssembly) |
| `tests/find_fuzz.js` | `planFind`, `planEvery` or `counting` in `lanes.js`; `findStart`, `findOpen`, `findClose`, `finder`, `asker`, `toCounted` or `everyAhead` in `wasm.js`; `findStart`, `findMore`, `finder`, `toCounted` or `everyAhead` in `llvm.js`. `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/split_fuzz.js` | `planSplit` in `lanes.js`, `splitAhead` or `splitter` in either backend, or how a whole list is remembered for undoing (`sprout_arr_whole`, `hold`). `NATIVE=0` and `VALGRIND=1` as above |
| `tests/bits_fuzz.js` | `planPacked`, `planFill` or `planOver` in `lanes.js`, or anything about a `packed` list in either backend (`skipBits`, `fillAhead`, `filler`, `sprout_bits_fill`). `NATIVE=0` and `VALGRIND=1` as above |
| `tests/places_fuzz.js` | `places.js`, `undo.js`, or `choose`, `within`, `risks` and `planTry` in `fastloops.js`, or `tester` and `tryStmt`/`tryx` in the backends (count 0: only its cases, one for each rule). It checks every claim as the program runs as JavaScript, also about another tester's programs (`places_fuzz.js fails_fuzz 40 7`) or a file. `NATIVE=0` and `VALGRIND=1` as above; keep the count below 60 |
| `tests/rows_fuzz.js` | `rows.js`, `rowsAhead` in either backend, `rowsStart`, `rower` or `along` in `wasm.js` (count 0: only its cases, one for each rule, and programs that have to stop). Run it under `stress.js` too, with `ANY=1`. `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/trees_fuzz.js` | enums that can hold themselves (`boxed`, `boxCase`, `boxLit`, `sameBox` and `matchx` in `wasm.js`), `tidy.js`, or what a round of a loop leaves behind (`leftBehind`, `tidyStart`, `G_KEEP`): count 0 is only its cases, and `ONLY=room` only the programs that make garbage by the hundreds of megabytes and may take 90. Run it under `stress.js` with `TIDY=1` too. `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/structs_fuzz.js` | anything about structs: how they're copied, kept, handed over or compared, `flat.js`, or lists, enums and maps with structs in them (count 0: only its cases). `NATIVE=0`, `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/lent_fuzz.js` | `lent.js`, `boxes.js`, or what `llvm.js` does with what's lent (`lentOf`, `begin`, `lastUses`) or handed over (`contents`, `giveTo`, `handsOver`), or who holds a value natively (count 0: only its cases, one for each rule, and rows of a million pieces with a small stack and little memory). It builds programs so that whatever is let go of turns into garbage at once (`tests/gone.js`, Linux only): much quicker than valgrind, but it doesn't see leaks. `QUICK=1` runs only that; `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/fastloops_fuzz.js` | `fastloops.js`, or loops over arrays in either backend (`NATIVE=0` runs only WebAssembly, and is quick) |
| `tests/contracts_fuzz.js` | contracts, `old(...)`, how `return`, `break` and `continue` leave a `try`, or a new kind of loop (does it check its `invariant`?). `NATIVE=60` builds more of the programs natively |
| `tests/nested_fuzz.js` | how arrays go in and out of WebAssembly, arrays inside structs, enums or arrays, `sort` there |
| `tests/fails_fuzz.js` | failing calls that are caught, the undo log, `inout` and `for &` |
| `tests/notes.js` | the notes for undoing in the runtime of `jsgen.js` (`$note`, `$tidy`, `$enter`, `$ok`, `$save`), or what it writes for a variable that a `try` or a function inside a function changes. It compares the runtime with a model that copies everything, checks how much room contexts take that go on and on, and that nothing stays open when a program ends |
| `tests/maps_fuzz.js` | maps, or `or` and `if let` on an element (`NATIVE=0` is quick, but only compares JavaScript with WebAssembly; `SPROUT=folder` as above) |
| `tests/numbers_fuzz.js` | int and float conversions, `min`, `max`, `floor`, `round` |
| `tests/loops_fuzz.js` | the never-ending-loop check |
| `tests/notes_native.js` | the notes for undoing natively: `sprout_tx_*`, `utx_*`, or how maps, lists, bytes and texts are changed inside a `try`. One program does whatever a list of numbers says, thousands of steps in contexts inside each other, and must say the same as JavaScript, also with the notes looked through all the time and with what's let go of turned into garbage. Then a case for each rule that random steps hardly ever need, and 41 ways to go on for long, with little memory and time (`TIMES=1` shows how long each takes; `[rounds]` 0: only the cases and those). `VALGRIND=1` and `SPROUT=folder` as above |
| `tests/stress.js fails_fuzz 40 7` (any tester's name, count and seed) | `chunkedLoop`, `outline` or `mayBeLong` in `wasm.js`: runs that tester with loops changing copies every few rounds (`ANY=1`: inner ones too, between any two rounds). `NATIVE=0` saves time. `NOTES=1` looks through the notes for undoing after nearly every one, instead of when there are thousands, in JavaScript and natively, and leaves room for only two of them at first in WebAssembly, so that they have to move: after changing those in `jsgen.js`, `llvm.js` or `wasm.js` (`full`), with any tester. `HASH=1` (with `text_fuzz 0` or `maps_fuzz 40 7`) gives the keys of maps only four hashes instead, so that every look-up finds other keys in its way: after changing how keys are looked up. `TIDY=1` lets loops in WebAssembly clean up in every round that took some memory: after changing `tidy.js`, or anything about addresses in `wasm.js` or `text.js`, with `trees_fuzz`, `text_fuzz`, `nested_fuzz` and `fails_fuzz`. `HIGH=1` puts all that a call makes in WebAssembly's memory beyond 2 GB, where an address is below 0 for JavaScript: after changing what `$wa` in `wasm.js`, or `live.js`, does with an address (use `>>> 0`). `TOP=1` puts, natively, the code of the functions that a program calls outside its functions in the place of those calls (`tests/outside.js`): after changing what `llvm.js` makes of code there, and with any tester |
| `tests/live.js` | `live.js`, or how WebAssembly lays out memory (`node --expose-gc tests/live.js` also checks that memory is let go) |
| `tests/shrink.js` | `shrink.js`, `live.js`, or the runtimes in `jsgen.js` and `wasm.js` (four at once: `0 4`, `1 4`, `2 4`, `3 4`) |
| `tests/sort.js` | `sort` in WebAssembly (with and without vectors) or natively (`NATIVE=0` leaves native out) |
| `tests/page.js` | `page.js` or `page.sp` (needs Playwright) |
| `tests/preview.js` | the playground's page preview, or `previewSide` in `page.js` (build the playground first; needs Playwright; give it a folder for pictures) |
| `tests/lsp.js` | `editor.js`, `lsp.js`, or the syntax (new syntax needs a case in `index` in `editor.js`) |
| `tests/vscode.js` | `editors/vscode/`, `tools/vscode.py`, or what `lsp.js` answers |
| `tests/floats.js` | how floats print |
| `tests/names.js` | what a backend calls things in the code it writes: programs may use any name for their own (20 seconds). `NATIVE=0` and `SPROUT=folder` as above |
| `tests/prover_fuzz.js` | `verify.js`, `smt.js` or `floatfacts.js` |
| `tests/library.js`, `tests/std_property.js` | the library |
| `tests/readme.js` (10 seconds) | the README, `docs/`, what a command says, or a new built-in function. It runs every block marked `nim` (GitHub has no colours for Sprout, and Nim's fit), which must print what its comments say; a block that starts with `$ sprout ...` must hold what that command really says; every link must lead somewhere, and `docs/guide.md` must know every built-in function |

What has worked, and what has gone wrong without it:

- **Break it on purpose.** After adding an optimization, disable each of its safety conditions in turn and confirm a test fails. Twice the tests were blind.
- **Stress fallbacks** by shrinking their thresholds temporarily (for lanes: the credit of 192 and 64). That found a wrong-answer bug after normal testing passed. Do this *before* pushing. For loops that move to their outlined copy in WebAssembly, `tests/stress.js` does it.
- **Make what a tester finds smaller** with `node tools/reduce.js file.sp` (`memory` for what valgrind finds, `web` for WebAssembly): a page of random code becomes a few lines in a minute.
- **Record fixed bugs** as an example in `examples/`, then `--update`.
- **Numbers a native test puts in must come from a file.** Written in the program, clang works out the answers while compiling, and the code that would run isn't tested.
- **Measure before building.** Edit the generated code by hand to see the most an idea could gain. That ruled out a large prover project for quicksort.

## Benchmarks

`python3 benchmarks/run.py` takes about 10 minutes, on a machine that does nothing else, and needs clang, rustc, go, java and python3. Then `python3 benchmarks/report.py` and `python3 tools/readme_numbers.py`, which writes the README's chart (`docs/assets/speed-*.svg`) and the sentences under it. It times whole commands, Node's start included; the web columns are programs written out by `benchmarks/sprout_run.js`, with no compiler in them. `python3 benchmarks/kinds/run.py` times 16 more kinds of programs against C, Rust and JavaScript (3 minutes; name some to time only those, and `11` for eleven rounds). `benchmarks/blood.py` compares with Blood, if it's installed (about a minute). `benchmarks/more/run.py 7` times 17 more languages (about 10 minutes; `--check` only checks their answers; `Julia R 7` times only those two and keeps the rest). Never edit `docs/benchmarks.md` by hand. Timings here swing by 30% or more, so compare with interleaved runs: `tools/time.py` for executables, `tools/time_wasm.js` for WebAssembly.

## Shipping

1. Tests pass.
2. `python3 playground/build.py`, then `python3 tools/check_playground.py` if Playwright is installed.
3. Commit in plain words and push to `main`: that's how this repo has been run. No pull requests so far.
4. The playground also lives as a private claude.ai artifact (link in HANDOFF.md). It must be updated separately, and only with artifact tools.

`playground/build.py` insists that `comptime.js`, `fmt.js` and `lint.js` match the copies inside `playground/template.html` exactly. If you change one, change both.
