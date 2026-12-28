# Unfinished work

Only on the development branch, saved here on 28 December 2026 before a break. **Take this folder out before anything goes to `main`.**

The goal is Blake's: three.sp ahead of C, and all its relatives, at all eight kinds of work, natively and in the browser. `main` holds the last release, `1ab90c4`; three.sp's `main` holds `16fa727`.

## 1. The compiler, in this branch's `src/`

- **Loops that do several rounds at once** (`src/abreast.js` and both backends) now also take contracts (`requires`, `assert`), `len(xs)`, and `%` and `/` by a fixed number. If a contract doesn't
  hold in one of the rounds, the group counts for nothing, and the loop as written says what's wrong.
- **In WebAssembly** floats that don't come from the round before no longer wait for it, numbers that a loop needs lie in memory, and eight bytes are noted for undoing in one go.
- **Natively** freed memory is kept instead of handed back to the system at once (`sprout_start`).
- **`copy_bytes`:** each of its two places is judged by itself (`placed` in `src/places.js`, `open` in `src/fastloops.js`).
- **A condition that can't fail** may hold anything, for a loop to get its quick copy (`scan` in `src/fastloops.js`). Before, a small function with a contract in a condition was in the way.

Tested: every case of `tests/abreast_fuzz.js` natively and in WebAssembly, and 80 random programs in WebAssembly, no mistakes. Before the last two small changes also `notes_web.js`, `bytes_fuzz.js`, and the cases of
`places_fuzz.js` and `fastloops_fuzz.js` for WebAssembly.

Still to do:

1. Cases for two copies in one `try` (`fastloops_fuzz.js`), for `placed` (`places_fuzz.js`: check it while the program runs, as it does with `sure`), and for `notes8` with two slices of the same bytes.
2. Random programs of `abreast_fuzz.js` natively. Break each new condition on purpose: does a test notice?
3. All the other testers and `stress.js`, the suite, and the 41 benchmark programs against the release.
4. `CLAUDE.md` (rows of `abreast.js`, `places.js`, `fastloops.js`), `HANDOFF.md`, playground, release.

## 2. three.sp's next version: `three-next.patch`

For `three.sp` in https://github.com/Kamausi/three.sp as of `16fa727`: `patch -p1 < three-next.patch`. Pieces of the world in which nobody turned, sized, tinted or grouped anything have no rows of their own, only places;
finding a thing's kind costs no call. It needs the compiler above to be quick.

First timings, middle frame in ms, 50,000 things (not the six rounds of the README's table): natively turn 1.0, wave 0.6, groups 0.7, look 0.25, glass 0.9, make 1.4, knot and ball 1.1, all ahead of C with clang and gcc.
In the browser a new scene takes about 1.8 to 2.1, C took 2.0 to 2.1 another time: to be timed side by side.

Still to do: `sprout fmt`; `rowsOf` in `tests/numbers.mjs` has to build a row from `bare` and `places` where a piece has none; all its tests; `CLAUDE.md` there (how a frame is made); new tables in `README.md` and `bench/README.md`.

## 3. Lists that a loop makes longer, filled in blocks: `lists-in-blocks.patch`

For `1ab90c4`: `patch -p1 < lists-in-blocks.patch`, then `python3 lists-in-blocks-web.py FOLDER` once, which adds the WebAssembly half and mends a comment without which nothing loads. Never run yet.
`lists-in-blocks.txt` is a first program to try it with, on every backend. A push costs 1 ns natively where writing into a ready list costs 0.2; this should take about 0.25 ms off a new scene in the browser.
