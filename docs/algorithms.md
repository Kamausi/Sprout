# Algorithms and references

What Sprout is built on, and what looks worth building next. Nothing here is copied code: each one is written from the published method.

## In use

| Where | Method | Source |
|---|---|---|
| Text of a float (native) | Schubfach: the shortest digits that read back exactly, using one 128-bit table | Raffaello Giulietti, *The Schubfach way to render doubles* |
| `sort` on numbers (native and WebAssembly) | Radix sort, 4 bytes a number where they lie close enough together | |
| `sort` on text (native and WebAssembly) | The next letters of each text side by side as one number (eight bytes natively, four or eight letters on the web), radix sort by those of its bits in which any two differ, and only texts that are equal so far go on with the letters after that | `sort_strs` in `src/llvm.js`, `tsort` in `src/text.js` |
| `split`, `join`, `replace` (WebAssembly) | Four letters looked at in one go; the length first, then all of it into its place once. A long part of a text is a note that says where it lies | `src/text.js` |
| Memory a loop no longer needs (WebAssembly) | A copying clean-up of only what the loop itself made, found from the variables that change in it; chains through the old places instead of a stack, and shared letters copied once, 256 bytes at a time | `src/tidy.js`; Cheney, *A nonrecursive list compacting algorithm* |
| Rows that are added to again and again (native and WebAssembly) | Unroll and jam: several rounds of the outer loops at once, once it's sure that rows don't meet and lists aren't the same one; the additions to each place stay in order | `src/rows.js`; Carr and Kennedy, *Improving the ratio of memory operations to floating-point operations in loops* |
| Loops that work with what's in a struct, or outside all functions (native and WebAssembly) | Loop-invariant code motion before anything else: a list or number that the loop can't change gets a variable right before it, so that every other row here counts for it too | `src/fields.js` |
| Loop index checks (native and WebAssembly) | Interval analysis, tested once before the loop; the loop then runs unchecked | `src/fastloops.js` |
| Loops with a loop in them that nobody knows beforehand how long it takes (floats: native and WebAssembly; whole numbers: native) | Eight rounds of the *outer* loop at once, one per vector lane, with a mask for the ones still going, through the function they call if there is one; the part of the body with effects then runs in order. When too few are left going, or a sum was too large, the loop as written does those eight. So it does when one never ends, which shows by what decides about it being the same as 64 rounds before | `src/lanes.js`, `wideLoop` in `src/llvm.js` |
| Code that mixes bits (native and WebAssembly) | Demanded bits: a sum of which only the low 32 bits are ever looked at is worked out in 32 bits, with no check; two shifts and an `|` that turn the bits round are one instruction | `low` in `src/llvm.js` and `src/wasm.js` |
| Overflow checks and division (native and WebAssembly) | Interval analysis of the whole program, with widening: the smallest and largest value of every whole number | `src/ranges.js`; Patrick and Radhia Cousot, *Abstract interpretation* |
| Loops over small lists (native and WebAssembly) | One round played through while compiling, the lists kept in registers, equal steps paired up in vectors | `src/small.js`; Larsen and Amarasinghe, *Exploiting superword level parallelism with multimedia instruction sets* |
| Functions that call themselves (native and WebAssembly) | Recursion unrolling: copies in place of the calls | `src/calls.js`; Rugina and Rinard, *Recursion unrolling for divide and conquer programs* |
| Quicksort's inner loop (native and WebAssembly) | The answers of a block of comparisons first, then the swaps, so there's nothing to guess | `planSplit` in `src/lanes.js`; Edelkamp and Weiß, *BlockQuicksort: avoiding branch mispredictions in quicksort* |
| Flags crossed out at steps (native and WebAssembly) | 64 to a word, a word's worth at a time | `planPacked` in `src/lanes.js` |
| Counting who holds what (native) | A variable that only looks at what somebody else holds isn't counted; everything is let go of after its last use, and the next piece of that size gets its memory | `src/lent.js`, `src/boxes.js`; compare Ullrich and de Moura, *Counting immutable beans*, and Perceus below |
| A `try` without notes for undoing (native and WebAssembly) | Every place it will touch is looked at before it starts; if they're all there, a copy runs that can't fail halfway. The same for a function that calls itself: one test, and then nothing in there can fail | `planTry` and `planFirm` in `src/fastloops.js` |
| Undoing what was written to a list in WebAssembly | A note for each write at first; after a few the whole list is remembered at once, and it needs no more notes until another `try` begins | `logall` in `src/wasm.js` |
| A `try` that goes on for long (native and JavaScript) | Only the oldest note about each place counts, and many notes about one list become a copy of it as it was. Each context's notes are looked through when more has come than was left, so that takes a fixed part of the time | `$tidy` in `src/jsgen.js`, `sprout_tx_tidy` in `src/llvm.js` |
| `sprout verify` | Weakest preconditions and a small SMT solver | `src/verify.js`, `src/smt.js` |
| `rand` | MRG32k3a: two combined recurrences, exact in 53 bits, proven never to overflow | Pierre L'Ecuyer, *Good parameters and implementations for combined multiple recursive random number generators* |
| `stats` | Neumaier's sum; variance corrected for the rounded mean | |
| `matrix` | Gaussian elimination with partial pivoting | |
| Compression | DEFLATE with Huffman coding | RFC 1951 |

`node tests/floats.js 3000000` compares the float text with JavaScript's.

## Next, in order of what they would change

1. **Writing a new piece into the one just taken apart**: the "reuse" half of [Perceus](https://www.microsoft.com/en-us/research/publication/perceus-garbage-free-reference-counting-with-reuse/), from the Koka language. Sprout does the other half already. The memory a piece leaves is the first to be given out again, so there may be little left to win: measure first.
2. **More library**: FFT, primes (Miller-Rabin).
3. **Text to float**: Eisel-Lemire, as in [fast_float](https://github.com/fastfloat/fast_float). Native uses the C library's `strtod` today.

## Looked at, and not worth it

- **Proving array bounds with relations between variables** ([Pentagons](https://www.microsoft.com/en-us/research/wp-content/uploads/2009/01/pentagons.pdf), [octagons](https://arxiv.org/abs/cs/0703084)) to speed up quicksort. Measured first: taking *every* check out of our quicksort by hand saves 7%, less than half its distance from C, and the checks in its two scans depend on what the array holds, which these methods can't see. LLVM already merges the rest. What did work was testing several places of a scan at once, which saves the wrongly guessed branches instead of the checks.
