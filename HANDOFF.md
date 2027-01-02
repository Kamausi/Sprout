# Handoff

Written 2 January 2027. Read [CLAUDE.md](CLAUDE.md) first for how things work; this is where they stand.

- **Version:** 0.7.1, on `main`. All 511 checks in `tests/run.js` pass, and every random tester was clean when last run.
- **Playground artifact:** https://claude.ai/artifact/CiPispq2skQmwL51K8z6TF (private to Blake; matches `playground/index.html` as of this handoff)
- **Town page artifact:** https://claude.ai/artifact/NGmxv8D8Yt1uhyowCFuGpz (private to Blake; built from `examples/web/`)
- **three.spr:** 3D scenes in Sprout after three.js, asked for by Blake, in a repository of its own: https://github.com/Kamausi/three.spr (its `CLAUDE.md` says how it works). It's a good test for the compiler: see the parts below. How it compares with C and with other engines is in its README.
- **React.spr** and **GSAP.spr:** pages and movement, after React and GSAP, also asked for by Blake, being built in repositories of their own (https://github.com/Kamausi/React.spr and https://github.com/Kamausi/GSAP.spr).
- **Physics.spr:** things that fall, bump and stack, asked for on 29 December 2026: https://github.com/Kamausi/Physics.spr. Springs, dragging and throwing belong in GSAP.spr.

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

## Newest: hashes, named numbers, longer loops

All of it came from building Physics.spr, and from writing the land generator of a world of blocks in Sprout (the same blocks as in JavaScript, 6 times as fast).

- **`>>>`** is a shift that fills up with zeros: `x >>> 0` is the lowest 32 bits as a number from 0 to 4294967295.
- **Sums for hashes stay in 32 bits** (`src/bits.js`): a variable with a `wrap_…` sum that only bit operations look at may be as large as it likes. Before, a product beyond 2^53 stopped a program whose data
  stays in WebAssembly's memory. Left out: such a variable that gets its value from an `if … else …`.
- **Numbers with a name cost nothing** (`let SHIFT = 6` outside all functions): they stand where they're used while the backends work. Natively that made Physics.spr up to nearly twice as fast.
- **Longer loops, and columns side by side in one list** (`xs[i * 64 + 3]`), are done several rounds at once.
- **The cache of built programs asks what the processor can do**, because two machines in a cloud had the same name, and the program built on one stopped on the other ("Illegal instruction").

What a world of blocks needs next, in this order: saving built into the language (being built: one function for any struct, with versions), work in the background on a second core, drawing blocks in
three.spr and standing on them in Physics.spr, three.spr and React.spr on one page, `sprout test` with a real start of the page, maps with whole numbers as keys.

## Before that: projects, libraries, and a page that's shown while it's written

- **`sprout new`, `add`, `remove` and `dev`**, and `sprout build` of pages without a flag ([docs/projects.md](docs/projects.md); `src/projects.js`, `packages.js`, `make.js`, `dev.js`). What a project uses
  stands in its `sprout.json`, with a hash of every byte; what's missing is fetched by itself. Nothing of a library runs when it's added. The editor knows libraries too.
- **A library can draw pages** with a JavaScript file of its own (`page`, `script`, `check`), so `sprout build` and `sprout dev` know nothing about React.spr or three.spr.
- **Building is two to three times as quick for programs that use libraries.** The compiler goes through a program several times until it knows what every function gives back, and made all the code each
  time, only to throw it away. Three smaller things, too: whether a name is ever assigned to was looked up in the whole program for each name; what a function changes was found out by following
  all its calls again for every caller (`V.ofPiece` keeps it now); and which numbers of a struct a function needs. A page of React.spr takes 0.29 s in a process that has done it before (0.86 s before
  that), GSAP.spr 0.6 to 0.7 (2.2), three.spr 0.9 (2.0). JavaScript, WebAssembly and native code of all 191 programs here and in the libraries stayed the same to the last byte.
- An empty file can be imported.

Still to do: keep what a page remembers when it's shown anew (copy the fields of the program's struct over to the new one, as long as they have the same names and types); `sprout test`; building only what
changed; `bin/sprout.cmd` was never tried on Windows. A real download showed what a stand-in on the same computer couldn't: a proxy leaves the line open, and breaks it off half a minute later.

## Before that: shorter programs for browsers

A library with a big struct that everything is handed (a page in React.spr, a stage in GSAP.spr) made long WebAssembly, and a browser compiles every function when it's first called. Two things in there
nobody needed:

- **Values that nobody looks at** (`src/slim.js`): reading one number of a struct in a list loaded all of its numbers, and threw the others away.
- **Notes for undoing where nothing can be taken back** (`takenBack` in `src/undo.js`): a function that no `try`, `or` or failing function ever reaches, on any way, writes to lists without asking whether
  to make a note. Natively that was so before.
- The WebAssembly of React.spr is 15% shorter, that of GSAP.spr 10%, that of three.spr 5%; the benchmark programs, which have few structs, stay as they were.
  One of them (`records`: it sorts and adds up structs) takes a quarter less time on the web, 86 ms instead of 113; none is slower.
- **What's left there:** a quarter of all code hands over the fields of structs, one by one, at every call. A struct with many fields could go as one address of a piece of memory that nobody changes while
  the call goes on. Whoever only hands it on would hand on the address, and only what a function reads itself would be loaded, once, at its start. The hard part is who writes that piece for a variable
  that changes, and that a loop that cleans up (`tidy.js`) knows about it.

## And before that: long texts that got lost on their way out of WebAssembly

React.spr's browser test found a mistake that every release before 0.6.1 has: a function in WebAssembly that gave back a **list of long texts put together by joining** could lose the last ones, and nothing said so.
Reading such a text wrote its letters out in the program's memory, that made the memory grow, and the code that was copying the list out went on reading where the memory had been.

- `$wa.str` (`long` and `spell` in `wasm.js`) now puts the letters together outside, so nothing in the program's memory changes while a result is copied out. That can't fail halfway any more either.
- It remembers the long ones in a list, and what they begin with. Lists of texts that share a beginning come out 20 to 80 times quicker (5,000 texts, each a letter longer than the one before: 1.4 ms, was 36);
  one text that grew letter by letter to 200,000 takes 5 ms, was 4.
- `tests/texts_out.js` tests that, and notices each of its rules when it's broken; `examples/long_texts_in_lists.spr` is what went wrong.

## Then: Sprout's files end in `.spr`

GitHub takes `.sp` for SourcePawn, and showed three.spr as written in that. Blake asked for `.spr`, which no language on GitHub's list uses.

- **Old files still run.** A program that ends in `.sp` works as before, and `import` finds modules that do (`S.beside` in `src/load.js`; of two with one name, the `.spr` file counts). The editor
  extension only knows `.spr`, so that it leaves SourcePawn alone.
- **GitHub doesn't list Sprout yet**, and can't be asked to before other people use it: its list (Linguist) wants about 2,000 files that aren't the author's, in many repositories, closes requests for new
  languages without that, and asks AI helpers not to open one before the conditions are met. So nothing has been sent. **All the rest is ready:** `python3 tools/linguist.py FOLDER` adds Sprout to a copy
  of Linguist (its entry, sample programs, a rule that tells Sprout's files from the pictures that games keep in `.spr` files, a test for that rule) and prints the request with their form filled in,
  with the link that counts the files. All their tools and tests passed with it (29 Dec 2026). The colours come from `editors/vscode/syntaxes/sprout.tmLanguage.json`, which has to stay in a folder of that name.
- Until then `.gitattributes` gives `.spr` files Nim's colours on GitHub, and keeps them out of the count of languages, here and in the three libraries. That line has to go when Sprout is on the list: then
  GitHub would call three.spr 35% Sprout.

## Before that: files in a program, on every backend

three.spr reads models with their pictures from files now, and a page has to carry them. No syntax changed.

- **`embed_bytes("car.glb")`** works natively and in WebAssembly too; until now a function with one in it stayed on JavaScript. The file lies among the program's constants, and every call gives back a copy
  of its own. `embed("words.txt")` is a text like any other from the start, so whatever is quick with a text is quick with that.
- **A mistake that older versions have:** the message says that such a path is relative to the program, but the commands looked where they were started. They look beside the program first now, and
  then there. `sprout verify` couldn't find any. Tested in the command line part of `tests/run.js`, and `examples/carried.spr` runs on every backend.
- `S.webModule` also says which functions are in there, those of modules too (`fns`), so that whoever builds a page can leave out what it won't need.

## Before that: contracts, remainders and lengths in quick loops, and memory that's kept

Blake wants three.spr to beat C, its relatives and the other 3D engines. This is what its next version asked of the compiler; the tables are in its own repository. No syntax changed.

- **More loops do several rounds at once** (`src/abreast.js`): the start of a round may also hold what a contract asks for, what a division of the counter leaves (`i % 250`, `i / 250`) and how
  long a list is. If a contract doesn't hold in one of the rounds, the loop as written does those rounds, and says what's wrong. 1,000 rounds with a contract in them went from 1.40 to 0.27
  nanoseconds each, natively. `tests/abreast_fuzz.js` has a case for each rule.
- **On the web, whole numbers that become floats** no longer make every round wait for the one before (`toFloats` in `wasm.js`): V8's instruction for it leaves half of the register as it was.
- **Natively, memory that's free again is kept** for what comes next, once a program has asked for 128 MB (`sprout_huge`). Linux takes large blocks back at once, and clears every page
  of the next one. A program that makes the same lists again and again went from 0.9–1.2 to 0.3–0.4 seconds, the Fourier transform takes a fifth less. Not from the start: a list that
  grows moves without being copied as long as its block is the system's, and three programs were up to a fifth slower.
- **Each of the two places of a `copy_bytes`** is judged by itself, so a test before a loop asks only for the one that isn't known (`placed` in `places.js`, `open` in `fastloops.js`). A `try` that
  writes to bytes in a struct is as quick as one that writes to a list.
- **A mistake that older versions have, natively:** what the compiler knew about the variable of an `if let` or a `match` could still be used after that was over, in a test before a loop, though
  the variable may never have got a value.

All 41 benchmark programs print the same with the old compiler and the new one. Lists that a loop makes longer come next: filled in blocks, length first (on the development branch, in `wip/`).

## Before that: small functions in loops, and web files half as large

This is the compiler's second half of the answer to C (see the next heading for the first). three.spr's frame is written anew over there.

- **Small functions that a loop calls stand in the loop itself** (`src/inline.js`, `tests/inline_fuzz.js`), and small structs that it works with are plain variables there, because everything that
  makes a loop fast has to see what a round does. A library can be written in small functions, as it should be, and a program that uses it pays nothing for them. Natively, what nobody calls after
  that isn't there at all, so the compiler knows more about what's left.
- **A list that a loop makes longer** keeps its length and end in registers meanwhile, in WebAssembly (`growing` in `wasm.js`, `tests/push_fuzz.js`).
- **Places by parts:** `w.moved[i >> 6]`, `i % 64` and `i / 64` are known to be there when `i` is.
- **Tests before loops ask everything once** (`testing` in `fastloops.js`), and tests that can never hold together are left out.
- **Web files got much smaller again.** All those copies of loops had made a page of three.spr three times as large. A loop with much in it is written only once now, and every finished function is made
  shorter (`src/slim.js`, `tests/slim_fuzz.js`): what's put into a variable and taken out at once stays where it is, and variables that are never needed at once share a place. In the file, the bytes
  that there are most of are one plain letter each (`toChars` in `wasm.js`). That page went from 1,060 to 324 KB, or 96 zipped; three.js's own code for the same scene has 572 and 143. The town in
  `examples/web/` has 281 KB, or 88 zipped: the last release made 698 and 190 of it.
- **`free()`** on what `Sprout.open` hands out gives its memory back at once.
- **Two mistakes that older versions have:** the third and later whole number that a WebAssembly function gives back could have a wrong upper half for a moment while V8 changes from its quick
  compiler to its good one ("memory access out of bounds", seen in 2 of 32 mixtures of the two): those travel in 64 bits now. And in JavaScript, a function in a variable was looked up after
  what's handed to it was worked out (`examples/swapped_function.spr`).

## Before that: loops that do eight rounds at once, whatever is in them

Blake wants three.spr to be faster than C, C++, C# and Objective-C, natively and in the browser. `bench/` over there measures it: eight kinds of work with 50,000 things, against careful
C that does the same (`node bench/run.js`). At the start C was ahead by 1.7 to 13 times. This is the compiler's half of the answer (`src/abreast.js`, `tests/abreast_fuzz.js`):

- **A loop whose rounds start with sums of their own does that start for eight rounds at once natively, and for two in WebAssembly:** sines and cosines, conditions, rows of numbers that go
  into bytes. Then comes whatever has to happen in order, one round after the other: adding up, copying what's in view. C compilers can't do that where there's a sine, a row or an order. Every
  number is the same to the last bit. A frame in which 50,000 things turn, are looked at and copied takes 0.75 milliseconds natively when it's written as one such loop, where C needs 1.3; in
  WebAssembly 1.6, where C needs 2.5.
- **A variable that only ever goes up** (`if near { out[k] = i; k += 1 }`) no longer keeps a loop from being checked once, before it begins (`climbs` in `fastloops.js`).
- **A test that could never pass** stood before nearly every loop that collects what it finds, so such a loop never took its quick copy: at most as many as the list is long isn't less than that.
  `within` in `places.js` leaves such limits out now. Merging two sorted lists went from 92 to 82 milliseconds, as fast as C.
- **`min` and `max` with a fixed number** are one instruction in WebAssembly: 1.05 to 0.25 nanoseconds a round.
- **Bytes stay in WebAssembly's memory between calls**, as lists did (`Sprout.open`, `sprout build --web`): `view()`, `read()`, `at(i)`. That's what a graphics card gets its numbers from.

## Before that: Sprout's own sine, and numbers in bytes

- **Sine and cosine are worked out by Sprout itself** (`src/sines.js`), with the same plain sums everywhere, so a number has the same last digit in a browser, in Node and natively. They were
  the C library's natively and V8's elsewhere, and those differ now and then. At most 0.8 of a step from the true ones (`tests/sines.js`).
- **Numbers can be written into bytes, and read from them, in place:** `write_f32`, `write_f64`, `write_i32`, `read_i32` and `copy_bytes`. A graphics card wants numbers of 32 bits, and a
  list in Sprout has 64 for each. What's no number is always written the same way, because processors differ there.

- **Places in bytes are looked at once, before a loop or a `try`,** as places in lists were already (`fastloops.js`, `places.js`): also several in a row, as `write_f32` and `copy_bytes` need
  them. Writing 50,000 rows of 16 numbers went from 6.3 to 0.36 milliseconds natively. While a loop runs like that, bytes are remembered whole for undoing, where they aren't too long.

- **A mistake that older versions have, natively:** in `ys[xs[i]]`, once a test before a `try` or a loop had shown that `xs[i]` is there, the look-up in `ys` went unchecked too, and read
  whatever lies next to the list. The compiler kept what's found and what's an index in one list; now they have lists of their own (`fast.ok` and `fast.at`, `vouched` in `llvm.js`).
  `examples/through_places.spr`; `places_fuzz`, `firm_fuzz` and `fastloops_fuzz` look places up through other places now. JavaScript and WebAssembly were right.

## Before that: lists in structs

three.spr keeps its world in one struct of lists, as most programs would, and that was up to 20 times slower than the same loop over lists with a name of their own: everything that
makes a loop fast only looked at those. Now such a loop gets a variable for each list and number that stays the same while it runs (`src/fields.js`, `tests/fields_fuzz.js`).
The same two programs written in different ways, in milliseconds, before and after (natively, then on the web):

| How it's written | Native before | now | Web before | now |
|---|---:|---:|---:|---:|
| 20,000 dots, 1,000 steps: four lists as parameters | 15 | 15 | 21 | 21 |
| ... in a struct (`d.x[i] += ...`) | 300 | 20 | 550 | 25 |
| ... in a struct handed over as `inout` | 350 | 18 | 580 | 21 |
| ... lists outside all functions | 80 | 20 | 2,300 | 2,300 |
| ... a struct of lists outside all functions | 315 | 20 | 2,400 | 2,400 |
| ... a list of structs, `for &p in ps` | 60 | 60 | 90 | 90 |
| Life: flat lists | 6 | 6 | 47 | 47 |
| ... lists of lists (`rows[y][x]`) | 46 | 46 | 126 | 126 |
| Matrix product: flat lists | 4 | 4 | 9 | 9 |
| ... lists of lists | 48 | 48 | 145 | 145 |

What's still slow there comes next, see "Next, in order". Also new:

- **A loop that can never end because of a number in a struct** (`while i < w.n { }`) stops with a message, as others did already. It hung on every backend.
- A variable of a module can't be used from outside; the message says so now, and what to do.
- A broken contract shows only the start of a long list or text (`$start` in `src/jsgen.js`). It held all of them, and took longer than the program.
- **`sprout fmt` changes only the space between things.** It wrote `0xff6347` as `16737095`, lost digits of large numbers and the marks in `1_000_000`, and had no test. It's written anew
  (`src/fmt.js`), breaks its own work off if anything but space would change, and every program in this repository is now as it writes it (`tests/fmt.js`).
- **A line that starts with `-x` is a value of its own**, `- x` goes on with the line before (`starts` in `src/lexer.js`). `if n < 0 { return -1 }` with `-n` on the next line used to be
  "can't apply '-' to void and int". Within brackets nothing new can start, so there it makes no difference.
- `sprout build` says how many bytes a file has. It counted letters, and those that WebAssembly is written in take two or three bytes.
- `FIELDS=1 node tests/stress.js TESTER` puts the lists of any tester's programs in structs. All testers of loops pass with it, so no speed-up gets lost that way.

## Then: quicker builds, and what a 3D library asked for

Blake asked what there is to learn from "FLTC". What's most likely meant is FTLC, a new and very quick C and C++ compiler by Rysana (rysana.com/ftlc). Its programs are about as fast
as Clang's by independent measurements; its builds take a fifteenth to a thirtieth of the time. How: one process from source to finished program, all cores, and nothing done twice.

- **A native program that hasn't changed isn't built again** (`src/native.js`): `examples/43.spr`, the largest here, 1.2 s instead of 5. The last 40 are kept.
- **WebAssembly is no longer made where nobody uses it** (`bin/sprout`): a web build of that program takes 2.4 s instead of 3.6, a native one 0.2 s less.
- **Large programs as one JavaScript file: a minute became 2.4 s** (`text` in `src/shrink.js`). It asked the text it was putting together for its last letter at every word, and for that
  Node has to copy all of it. The file is the same to the byte.
- **`tan` works natively** (`examples/slopes.spr`). three.spr was the first to need it.
- **What three.spr taught:** a long loop that writes to lists inside one `try` notes down every write for undoing. A small `try` in each round instead, which the compiler can test
  beforehand, made its frames twice as fast (29 to 15 ms for 50,000 things). The compiler could do that by itself where the `else` is empty.

## Then: raw bytes, and functions that can fail

Eighteen more kinds of programs were written, to find where other languages are still ahead: checksums, base64, FFT, equations, a sudoku and so on. They're in
`benchmarks/kinds/` now, with the sixteen from before, so the chart in the README says where Sprout is behind. At first plain JavaScript was up to 20 times as fast
as our web version on some of them. Milliseconds before this batch and after it (only those that changed much):

| Program | Native before | now | C | Web before | now | Plain JavaScript |
|---|---:|---:|---:|---:|---:|---:|
| base64 | 138 | 98 | 103 | 3,952 | 226 | 271 |
| fft | 212 | 155 | 132 | 5,169 | 303 | 260 |
| lu | 49 | 52 | 49 | 2,111 | 169 | 310 |
| lz | 263 | 236 | 200 | 1,372 | 346 | 512 |
| tokens | 108 | 108 | 87 | 655 | 212 | 348 |
| crc | 255 | 253 | 255 | 844 | 341 | 293 |
| union | 118 | 67 | 78 | 475 | 203 | 349 |
| blur | 31 | 26 | 23 | 118 | 63 | 140 |
| sparse | 169 | 158 | 151 | 414 | 231 | 339 |
| sudoku | 1,017 | 618 | 428 | 1,125 | 897 | 1,014 |

- **Bytes live in WebAssembly's own memory** (`bytesCall` and `views` in `src/wasm.js`, the functions for them in `src/text.js`, `tests/bytes_fuzz.js`). A function with
  bytes in it used to stay on JavaScript. A slice of bytes is only a header that says where to look, and still shows the same bytes, also after a trip outside.
- **On the web a list that's written to again and again is remembered whole**, and needs no more notes for undoing until another `try` begins (`NOTED` and `logall` in
  `src/wasm.js`, `tests/notes_web.js`). A `try` around a loop over a list from outside made a note for every single write.
- **Lists and bytes that only one function can see need no notes at all**, and neither do lists that a function was handed if nobody looks at them after a failure
  (`src/undo.js`).
- **A function that calls itself has a copy that can't fail** (`planFirm` in `src/fastloops.js`, `tests/firm_fuzz.js`), natively and on the web: one test at the start for
  every place that it needs, however deep it goes. That's what a sudoku solver spends its time on.
- **On the web, whole numbers that always fit in 32 bits are kept in 32 bits** where that's cheaper (`wordVars` in `src/wasm.js`; `WORD=1 node tests/stress.js TESTER` does it
  to every variable that it can be done to).

Four bugs found on the way, all of them in `main` until now:

- **A check was left out that was needed.** In `xs[len(xs) - 1] = { ...pop(xs)... }` the index is worked out before the list gets shorter, but the compiler judged it by the
  length afterwards. Natively and on the web the number was then written outside the list, where JavaScript rightly failed. The same for `f(&xs[...], ...)` and for a loop's
  first bound (`touches` in `src/places.js`, `examples/worked_out_first.spr`, `tests/places_fuzz.js`).
- In JavaScript, `for i in a..{ ...; b }` ran the block before it worked out `a` (`tests/order_fuzz.js` has such loops, and blocks as parts of expressions, now).
- Natively, `read_f32` and `read_f64` took a place just before the start of the bytes for one inside, and read memory that isn't the program's
  (`examples/float_out_of_bytes.spr`).
- A module called like a function of the program, with a function called `first` in it, didn't build natively. What the compiler adds to a name begins with a `$` now, which
  no name in a program can have (`tests/names.js`).

## Before that, too: whole numbers side by side

- **A loop whose rounds each go on until their number is done** (halve it or triple it and add one, until it's 1; how many digits; a small interpreter) does eight
  rounds side by side natively, also through a function call (`planLanes` in `src/lanes.js`, `wideLoop` in `src/llvm.js`, `tests/chains_fuzz.js`). A round that's done waits for
  the others, so it keeps count of whether that pays, and goes on one by one if it doesn't. `collatz` 402 to 158 ms, where C takes 344.
- **Where only the low 32 bits of a sum matter, 32 bits are worked out**, and turning bits round is one instruction (`low` and `turned` in both backends,
  `examples/turning_bits.spr`, `tests/low_fuzz.js`). `wrap_add` and its sisters work in WebAssembly too. `hash` 41 to 37 ms natively, as C, and 109 to 78 on the web.
- **Less asking natively:** a function that nobody calls inside a `try` doesn't ask whether its writes must be noted, how long a list parameter is and where it lies is read once per
  call, and what's handed over in front of a `&struct` isn't counted twice. `queens`, `machine` and `records` are level with C or a little ahead now.

Bugs found on the way, all fixed. The first four had been in `main`:

- **A loop that never ends wasn't noticed when several rounds ran side by side:** natively it went on for ever, and in the browser too if half of them were stuck.
- **On the web, a result that lies beyond 2 GB of memory came back wrong**, without a word. `HIGH=1 node tests/stress.js TESTER` puts everything there.
- Writing a number beyond 2^53 into bytes stopped programs in JavaScript (`examples/bytes_keep_low_bits.spr`).
- Natively, `text(bytes)` kept the mark that some files start with to say that they're UTF-8; JavaScript leaves it out (`examples/bytes_that_are_no_text.spr`).
- While this was built: loops with large products were slower side by side than one by one, so those stay as they were.

## Then: the README

Blake asked for a full overhaul. [README.md](README.md) is new from top to bottom, short enough for a phone. [docs/guide.md](docs/guide.md) is new too: the
language in ten minutes, and every built-in function. `tests/readme.js` runs all the code in them and in the rest of `docs/`, compares what's printed with the
comments beside it, checks what `sprout check` and `sprout verify` are said to answer, and follows every link. The chart and the sentences about speed are written
by `tools/readme_numbers.py` from the benchmarks' results: run it after them, and never change those numbers by hand. `.gitattributes` makes GitHub colour `.spr`
files (as Nim, which fits best) and leaves the built playground out when it works out what this repository is written in: it said HTML.

## Earlier still: other kinds of programs

Seven programs say little about the eighth, so Blake asked for two things ("Do both"): faster native `words` and `sort`, and finding the
kinds of programs where other languages are still ahead. Sixteen more were written in Sprout, C, Rust and JavaScript (`benchmarks/kinds/`, run
by `python3 benchmarks/kinds/run.py`). At first native Sprout was behind the faster of C and Rust on all sixteen. Now, with the eighteen that came later, in
milliseconds, best of 11 runs taking turns:

| Program | Native | C | Rust | Web | Plain JavaScript |
|---|---:|---:|---:|---:|---:|
| life | 22 | 133 | 155 | 75 | 361 |
| matmul | 17 | 38 | 40 | 50 | 215 |
| collatz | 158 | 350 | 348 | 446 | 3163 |
| ssort | 30 | 98 | 61 | 70 | 213 |
| trees | 79 | 155 | 154 | 78 | 164 |
| edit | 58 | 148 | 97 | 177 | 330 |
| search | 118 | 184 | 184 | 164 | 348 |
| probe | 76 | 96 | 92 | 177 | 329 |
| heap | 39 | 47 | 48 | 90 | 124 |
| rays | 23 | 29 | 27 | 62 | 81 |
| table | 42 | 57 | 47 | 163 | 260 |
| machine | 47 | 52 | 55 | 169 | 228 |
| union | 65 | 72 | 77 | 187 | 312 |
| flips | 188 | 203 | 227 | 297 | 355 |
| bignum | 27 | 29 | 29 | 54 | 172 |
| fsort | 71 | 321 | 75 | 211 | 239 |
| blur | 23 | 24 | 23 | 61 | 135 |
| base64 | 97 | 99 | 139 | 224 | 266 |
| crc | 252 | 254 | 254 | 341 | 290 |
| records | 45 | 45 | 67 | 140 | 327 |
| hash | 37 | 37 | 38 | 78 | 110 |
| spectral | 101 | 101 | 101 | 196 | 195 |
| sparse | 150 | 148 | 159 | 233 | 335 |
| queens | 11 | 11 | 11 | 40 | 41 |
| lu | 48 | 47 | 45 | 167 | 303 |
| fft | 144 | 134 | 129 | 313 | 275 |
| lz | 235 | 196 | 228 | 329 | 511 |
| merge | 101 | 82 | 80 | 136 | 440 |
| tokens | 108 | 86 | 83 | 209 | 334 |
| perm | 17 | 12 | 38 | 134 | 111 |
| knap | 26 | 18 | 79 | 72 | 121 |
| sudoku | 617 | 422 | 555 | 895 | 1007 |
| floyd | 58 | 73 | 28 | 171 | 308 |
| kmer | 50 | 19 | 34 | 99 | 284 |

What that took. Every rule below was broken on purpose, one at a time, to see that a tester notices:

- **Small structs are plain numbers side by side** natively (`src/flat.js`, `examples/side_by_side.spr`, `tests/structs_fuzz.js`): in
  registers, or in a list one after the other, with no memory of their own. `rays` 503 to 19 ms, `search` 924 to 98.
- **A `try` costs next to nothing when there's nothing to put back**, natively and on the web (`src/undo.js`, `src/places.js`,
  `tests/places_fuzz.js`): what a failure must undo, and which places in lists are always there, is worked out while compiling. `matmul`
  950 to 32 ms, `flips` 2,678 to 167.
- **Native text is built 16 bytes at a time**, in memory from our own lists of free blocks, and put together, counted in maps and split right
  where it's needed, without steps in between (`tests/texts_native.js` calls these functions from C). `words` 72 to 26 ms, `table` 173 to 37,
  sorting texts 121 to 24.
- **An `if` that only picks a number is no longer guessed at** (`planPick` in `src/ranges.js`, `examples/either_side.spr`,
  `tests/pick_fuzz.js`): both sides are worked out and one is taken, if their sums can't overflow. `collatz` 494 to 244 ms.
- **Loops over whole numbers do thousands of rounds without checking each sum** (`src/stretch.js`, `src/vectors.js`,
  `examples/many_numbers.spr`, `tests/stretch_fuzz.js`): the numbers are looked at along the way, and if one was too large the stretch
  counts for nothing and the loop as written does those rounds. That's how clang gets to do eight at a time, and the browser two.
- **Loops that ask in every round whether they're at the edge of a row** are taken apart into the edges and the middle
  (`src/middle.js`, `examples/rows.spr`, `tests/middle_fuzz.js`). With the step above, `life` 145 to 23 ms.
- **Natively, code outside functions is as fast as inside one** (`V.withOwn` in `src/llvm.js`, `examples/outside.spr`): what no function mentions
  is a variable of its own to it. A grid changed inside a `try` 74 to 22 ms, a sieve 232 to 108. `TOP=1 node tests/stress.js TESTER` runs any
  tester with its functions' code moved outside them.
- **Natively the compiler knows how large the numbers in lists, maps, fields, enum values and parameters can get** (`V.ranges(prog, true)` in
  `src/ranges.js`, `examples/travelling_numbers.spr`, `tests/whole_fuzz.js`): from everything the whole program ever puts there, with lists that
  may be the same one taken together. A sum that's known to fit needs no check. For this, functions that nobody calls aren't built. And clang no
  longer pairs up separate sums in programs with few floats: that made code that mixes bits, like `hash`, a third slower.
- **On the web, `split`, `join`, `replace`, `repeat`, `lower`, `upper`, `to_int`, `to_float` and sorting texts work in WebAssembly's own memory**
  (`LONGER` in `src/text.js`, written in the small language of `src/low.js`; `ONLY=parts` and `ONLY=sorting` of `tests/texts.js`). They went through
  JavaScript, one text at a time. `table` 612 to 148 ms and `ssort` 392 to 63, where plain JavaScript takes 254 and 197.
- **Rows that are added to again and again, as when matrices are multiplied** (`src/rows.js`, `examples/rows_and_picks.spr`, `tests/rows_fuzz.js`): four
  rounds of both loops around the row in one go natively, two rows and four rounds on the web. `matmul` 44 to 17 ms, where C
  takes 39, and 80 to 52 on the web.
- **Which of two elements is smaller is a coin toss too** (which child in a heap): `planPick` takes it without a jump where this round gave the variable a
  value already (`freshOnes`), and needs no test when the condition has worked out the same sum. `heap` 51 to 42 ms. clang takes such a pick apart into jumps
  again if both halves of an `&&` decide it, or if there are two copies of it: so the first half jumps, and only the second decides.
- **Natively the program's functions are its own** (`internal`), so clang sees what they're called with. `flips` 193 to 185 ms: enough
  to pass C, not by much.
- **On the web, enums that hold themselves (trees, linked lists) live in WebAssembly's own memory** (`boxed` in `src/wasm.js`, `examples/trees_and_rows.spr`,
  `tests/trees_fuzz.js`): `trees` 303 to 71 ms, where plain JavaScript takes 182.
  And **loops there clean up after themselves** (`src/tidy.js`): putting a million numbers into a tree, one by one, needs 77 MB instead of 365, Node's own included.
  Not cleaned up yet: what a loop puts into lists or maps from before the loop, and what a function that calls itself leaves behind.
- **Text that grows is no longer copied at every step** (`examples/growing_text.spr`, `tests/grow_fuzz.js`): behind a variable it already
  wasn't; now also in a list, struct, map, global or `arena`, inside a `try`, and after somebody looked at it. Growing one to 200,000 letters
  takes a few thousandths of a second where it took half a second and up to gigabytes. On the web too: a long text there points into a
  block with room behind it, and the shorter ones it grew from keep theirs.
- **Things are let go as soon as nobody uses them any more**, in every round of a loop, and texts and enum values inside a `try` too.
- **Small linked pieces are made, copied and let go of by code of their own** for each type (`src/boxes.js`, `examples/long_rows.spr`), and
  **variables that only look at what somebody else has aren't counted** (`src/lent.js`, `examples/only_looking.spr`, `tests/lent_fuzz.js`).
  `trees` 464 to 66 ms, `machine` 120 to 44.
- **A `try` whose places can be tested beforehand runs without notes for undoing** (`planTry` in `src/fastloops.js`, `examples/tested_first.spr`),
  natively and on the web. `heap` 108 to 47 ms, 136 to 88 on the web.
- **One rule for structs that change while they're being used**, the same everywhere ("A struct is a value, `&place` is a place" in CLAUDE.md).
- **`tools/reduce.js`** makes a failing program smaller by itself.

Bugs found on the way, all fixed. All had been in `main`:

- A `try` that went on for long remembered every single write, and kept every list and struct that was let go of in it: it ran out of memory after some
  millions of rounds, natively as well as in JavaScript and in the browser (`examples/long_try.spr`, `tests/notes.js`, `tests/notes_native.js`).
- **A program could read or write past the end of a list, or get wrong numbers**, natively and on the web, if it looked at a list's length or
  used its places after a struct was written out with a `push` or `pop` in it (`P { a: pop(xs), b: xs[1] }`). The checker kept the values of a
  struct literal twice, so what the compiler knew about the list's length was off by that one (`examples/in_the_middle.spr`).
- On the web, a program stopped ("Cannot convert a BigInt value to a number") when `to_int` read a number beyond 2^53, or a map held one. And `to_int`
  of a number that doesn't fit in 64 bits wrapped it round in JavaScript, and gave the largest number natively: now it fails, everywhere. `int` of
  such a text stops the program, as `int` of a float that's too large does (`examples/numbers_in_text.spr`, `examples/numbers_as_values.spr`).
- **On the web, wrong numbers were put back when a long `try` with small ones inside it failed** (from 65,536 notes on): the notes for undoing need more
  room then, and got it where rounds of the loop had given memory back, while old notes about that memory were still there and wrote into the others.
- **On the web, a text could turn into another one in a `while` loop whose condition changes it** (`while next(&p) { ... }`): what the condition does
  wasn't looked at when deciding whether a round may give back the memory it took. Both are cases in `tests/text_fuzz.js` now.
- Natively, letting go of a long row of pieces that hold each other (a linked list of a few hundred thousand) crashed the program. So did comparing two
  of them with `==`, and in JavaScript that failed from a few thousand pieces on (`examples/trees_and_rows.spr`).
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
- **Flags kept as bits** (`planPacked`, `planFill`, `planOver` in `src/lanes.js`, `examples/flags.spr`): a list of bools that one function makes for itself, with a loop that crosses out every so-manieth one, is kept 64 to a word. `sieve` 81 to 22 ms natively, 114 to 46 on the web. Not done: such lists handed to another function, kept in a struct, or made at the top of a program.
- **Quicksort's inner loop, 64 places at a time** (`planSplit`): the answers of 64 comparisons are noted without guessing, and the list ends up exactly as the loop as written leaves it.
- **Strings and maps live in WebAssembly's own memory** (`src/text.js`, `examples/text_memory.spr`). Memory made in one round of a loop is given back at its end (`givesBack` in `src/wasm.js`) when nothing older could still point to it. Long joins are only put together when someone reads them. Maps can only be a function's own variables there; maps handed over or kept in lists stay on JavaScript, as does a function that passes strings to one that isn't compiled.
- **Float loops over lists do two rounds at a time** in WebAssembly (`planPairs`, `examples/two_rounds.spr`). An odd round goes first, so that the pairs fall on the same places for every `i`: without that, one processor (Xeon at 2.3 GHz) kept `nbody` behind Blood. Check speed claims on more than one machine. Not done: `if` inside such a loop, lists of ints, and `while` loops.
- **Native sorting**: 4 bytes each when the numbers lie within 2^32 of each other, shared out by the top 8 bits so each share fits the cache, then 12 bits at a time (`RADIX` in `src/llvm.js`).
- **Long loops inside loops are fast from their first run in WebAssembly** (`chunkedLoop`, `mayBeLong` and `warm` in `src/wasm.js`, `tests/stress.js`): they move to a copy of themselves in a function of its own, called again and again, because V8 only uses its optimized code from a function's next call. Not done: a short `while` nobody can size beforehand stays as it was.
- **Conditions count as proof that an index is in range** (`src/fastloops.js`, `examples/52.spr`). A condition that *fails* takes the `else` too, so then the `else` learns nothing.
- **Built web files hold only what the program uses** (`src/shrink.js`, `pack` in `src/wasm.js`). The compiled part is written as characters, not base64, which zips up to a fifth smaller.
- **Web pages written in Sprout** (`std/checked/page.spr`, `src/page.js`, [docs/pages.md](docs/pages.md)): `while page.next() { ... }` describes the page each turn, and only what differs is changed. `sprout build app.spr --page` makes one HTML file, and the playground shows it live as you type, in a sandboxed frame. Not there yet: WebGPU, sound, storage, addresses within a page; pages in more than one `.spr` file haven't been tried.
- **Data can stay in WebAssembly between calls** (`src/live.js`: `Sprout.open`, `sprout build --web`). `examples/web/` is a page made with it: town, map, crowd and a small WebGPU renderer, with a plain canvas where there's no WebGPU. For the per-frame number work (positions into matrices, then what's in view) three.js 0.188 takes 3.5 to 4 and 1.7 ms, Sprout 1.2 and 0.3, with identical results; three.js does far more than Sprout's small renderer.
- **Walking maps and crowds**, asked for by Blake after seeing Blood's `navcat.blood` (no source for it could be found). `std/checked/navmesh.spr` and `std/checked/crowd.spr` follow Recast and Detour. Compared with navcat (JavaScript): the same polygons on 400 random levels, and the same routes on 1,800 random trips.
- **A language server**, `sprout lsp` ([docs/editors.md](docs/editors.md)), and **a VS Code extension** (`editors/vscode/`, packed by `python3 tools/vscode.py`). Names are looked up in the plain parse, so it works in code with mistakes in it. `rename` is done on a copy first, and refused if any name would then mean something else. Every edit checks the whole file again, which is the thing to improve if that becomes slow. Tried in a real VS Code 1.105 in the browser, not in the desktop app. It isn't in the marketplace: that needs Blake's account, and a `publisher` name in `package.json` to match.
- **Every file has its own types** (`src/names.js`, `examples/51.spr`).
- **The prover handles maps, strings, floats and structs** (`src/verify.js`, `src/floatfacts.js`). A string is a number to the solver, and each literal has its own. A counterexample with floats is worked out with real float arithmetic before it's shown (`V.breakFloats`). Six ways it could once claim something false are in `examples/verify/traps.spr`.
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

1. **Functions that use what stands outside them, on the web.** Such a function never becomes WebAssembly (`mine` in `src/wasm.js`), and then a loop in it is a hundred times slower (the
   table under "Newest"). Whatever never gets another value could be handed over as one more parameter that nobody sees, from the outside and from function to function; what does change
   could go in and come back out.
2. **Lists of lists** (`rows[y][x]`), and lists of structs that are in a list (`ps[i].xs[j]`): 3 to 16 times slower than a flat list. Before the innermost loop: is the row there? Then
   `let row = rows[y]`, and the loop runs with that; otherwise as it's written. Only where nothing in the loop changes `y` or puts another list into a list of such lists. It fits in
   `src/fields.js`, which does the same for structs.
3. **The kinds of programs where C or Rust is still ahead** (the table above; the chart in the README). What each of them waits for, as far as it's known:
   - `kmer` (counting pieces of a long text): every piece is made into a text of its own before the map is asked. Look it up where it stands, and make the text only if it's a new
     key.
   - `floyd`: ahead of C, but Rust, whose version copies the row it adds to first, takes half as long. Our inner loop doesn't run in long stretches (`planStretch`), because it
     reads from another place of the list that it writes to. The two rows are the same one or don't touch at all, so a look at how far apart they are, before the loop, would do.
   - `knap`, `perm`, `merge`, `lz`, `tokens`: checks of sums and places that the compiler can't rule out in loops that go backwards or in uneven steps; `merge` copies
     whole structs through memory.
   - `sudoku`: what's left are the notes for undoing. Natively a note is still made by a call.
   - `fft` and `lu` take 1.1 times the faster one's time natively.
   - On the web: `fft`, `crc` and `perm` take about 1.2 times plain JavaScript's time. A variable of which only the low half counts, but that doesn't always fit in 32 bits
     (`crc`), could be kept in 32 bits too.
4. **On the web:** `slice` and `concat` of lists keep a function on JavaScript, and sorting floats goes through JavaScript. So do enums that hold themselves
   when a function gets them from outside, or gives them back there. Code outside functions never runs as WebAssembly at all, so a long loop there is as slow
   as in plain JavaScript.
5. **Native `sort`** still takes longer than our own web version at the work itself (the Blood table in `docs/benchmarks.md`). Part of it is that a native
   program gets its memory fresh from the system each time; measure that first, then try sorting inside the list itself.
6. **Structs that hold a list or map of themselves** (`struct Node { kids: [Node] }`) aren't native yet: only an enum can. Their description would have no
   end; a letter in it for "look in the box" would do.
7. **More of the page library:** storage, then WebGPU. After that: a debugger, `sprout test`, a web server, and a way to call JavaScript libraries.
8. **Where Blood is ahead:** its smallest web program is smaller (1.3 KB against 2.3), its native `words` too (139 KB against 159: leaving out the parts of
   the C runtime that a program doesn't use, when linking, should win that back), and its property tests with shrinking are worth having.
9. **Prove more.** `matrix`, `navmesh` and `crowd` still check their contracts as they run. `sprout verify --all` on any of them doesn't finish in 50 seconds: `matrix` is all `i * n + j` indexes, which need a better way to bound products. Enums, globals and `for &x in xs` can't be verified yet, and nothing is known about the size of a rounding error.
10. **Maps everywhere in WebAssembly's memory:** as parameters, results, and inside lists and structs.
11. **More library:** FFT, primes.

A message about something that went wrong names the line but not the file, and the line may be in a module: `(line 167)` of `three.spr`, say. The nodes know it (`file`; for a contract's
clause, `clause.expr.file`). Lines of module number k could count from k million up, and a table of names put that right where a message is written, in all three backends.

Ideas for quicker builds, measured on `examples/43.spr` but not built: clang's last step (writing machine code, 1.3 of its 3 s) could run on all cores; a build without optimizing takes clang 0.2 s, good for trying things out; `src/places.js` is the slowest of our own passes (0.24 s).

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
- Structs are passed to WebAssembly functions field by field, so programs with big structs compile large: the town module is about 281 KB (88 KB zipped).
- With `Sprout.open`, a contract that breaks or an int past 2^53 stops the call without saying which line; `Sprout.load` does say.
- Native can't build: untyped code, `<suspends>` functions (`sync`, `race`, `spawn`), closures, `open`. It says why, and `sprout run` still works.
- A contract that uses `old(...)`, `forall`, `exists` or reads an array blocks a native build until it's proven. WebAssembly now runs them, so the same could be done natively.
- A call that passes `&ps[i]` along with a list that could hold the same struct stays on JavaScript, and so does a `for &x in ps` that replaces elements of `ps`'s type.
- `old(xs[i])` inside a `forall` keeps a function on JavaScript, and so does reading a variable of the top level that changes.
- Not in this repo: sources for the bundled packages.
- The Verse comparison (`benchmarks/verse/`) has never been compiled: it needs Fortnite's editor.
- **From Blake's starred repositories** (gone through in December 2026; ideas only, and code only where the licence allows it): Rattle's zlib unpacks 1.5 times as fast as libdeflate through tables in which one
  entry holds two letters, or a whole match; Blaze (another new language) would be worth a race; camera-controls has a camera that glides and `fit`, for three.spr; Rapier and cannon-es are what Physics.spr
  is measured against. RaySynapse, sent by Blake, has a good animation graph, hidden things left out and rain as a function of time, all under MIT: worth reading before three.spr gets characters.
- Blake says Claude Duet has worked on Sprout too, so run `git pull` before starting.

## Setting up

Node 18 or later runs everything except native builds. Those need clang (18 was used). Optional: valgrind; Playwright with Chromium; rustc, go and java for benchmarks.

```
git clone https://github.com/Kamausi/Sprout.git && cd Sprout
node tests/run.js
```
