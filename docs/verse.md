# Sprout and Verse

Verse is Epic's language, and where Sprout's failure model comes from. It is also the one language
here that **we could not run**: as of December 2026 it only runs inside Unreal Editor for Fortnite
(UEFN). Nothing below about Verse is measured. It comes from the
[Book of Verse](https://github.com/verselang/book) (read at its 18 December 2026 revision) and
Epic's own documentation.

## Speed: not known

We have no Verse timings, so we make no speed claim either way. To get them,
[`benchmarks/verse/`](../benchmarks/verse) has the same four small programs for both languages:

1. Add `sprout_bench_device.verse` to a UEFN project, build Verse code, place the device, and start
   a session. The Output Log prints a `VerseProfile` time for each program. (It was written from
   the documentation and has never been compiled, so it may need small fixes.)
2. Run `bin/sprout run benchmarks/verse/sprout_bench.spr` on the same machine, or `sprout build` it.

The answers must match: 6765, 669, 949 and 118535743. For reference, Sprout's times on our 2-core
cloud machine, in milliseconds (first run, then the average of 200 more):

| program | run (WebAssembly) | native build |
|---|---:|---:|
| fib 20 | 0.25, 0.05 | 0.014, 0.013 |
| sieve 5000 | 0.15, 0.04 | 0.016, 0.007 |
| mandelbrot 60×60×50 | 0.43, 0.18 | 0.157, 0.126 |
| lcg 50000 | 0.40, 0.21 | 0.150, 0.144 |

## The four bugs

| bug | Verse (documented) | Sprout (tested) |
|---|---|---|
| index out of bounds | indexing can fail, so it only compiles where failure is handled | the same |
| division by zero | integer `/` can fail, so it only compiles where failure is handled | the same |
| overflow | depends on the VM: the newer VerseVM has unbounded ints; the older BPVM stops with a runtime error | `sprout verify --all` finds it before running, with a counterexample; otherwise the program stops with an error |
| loop that never ends | the runtime stops it with an error (`ErrRuntime_InfiniteLoop`) | with a `decreases` clause, found before running; without one, stopped when a round changes nothing that could end the loop. Other endless loops hang |

## Where Verse is ahead

- **Integers of any size**, on the newer VM. Sprout's stop at 64 bits.
- **Runaway loops are always stopped**, by a time limit. Sprout catches only those it can be sure of
  unless you write a `decreases` clause. (The other side of a time limit: Epic's forums have reports
  of it stopping code that wasn't looping forever.)
- **Exact fractions.** Integer division gives a `rational`; Sprout's truncates.
- **Unreal.** An engine with a large game API. Live variables (reactive `upon`/`when`) are planned
  but not released.

## Where Sprout is ahead

- **It runs anywhere**: any browser, Node, or a native executable. Verse needs UEFN.
- **It proves things.** `requires`, `ensures`, `invariant`, `forall` and `decreases` are checked for
  every input. Verse's nearest feature, refinement types (`type{_X:int where 0 <= _X}`), allows only
  literal bounds on a single value, and its `<converges>` (always finishes) can't be written on an
  ordinary function.

## The same in both

Failure as control flow, rollback of failed code, effects in function types, and structured
concurrency (`sync`, `race`, `spawn`).
