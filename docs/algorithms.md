# Algorithms and references

What Sprout is built on, and what looks worth building next. Nothing here is copied code: each one is written from the published method.

## In use

| Where | Method | Source |
|---|---|---|
| Text of a float (native) | Schubfach: the shortest digits that read back exactly, using one 128-bit table | Raffaello Giulietti, *The Schubfach way to render doubles* |
| `sort` on numbers (native) | Radix sort | |
| `sort` on text (native) | Merge sort | |
| Loop index checks (native) | Interval analysis, tested once before the loop; the loop then runs unchecked | `planFast` in `src/llvm.js` |
| `sprout verify` | Weakest preconditions and a small SMT solver | `src/verify.js`, `src/smt.js` |
| Compression | DEFLATE with Huffman coding | RFC 1951 |

`node tests/floats.js 3000000` compares the float text with JavaScript's.

## Next, in order of what they would change

1. **Relations between variables** (`i < j`, `lo <= hi`), so bounds checks in loops like quicksort's can be proved away. [Pentagons](https://www.microsoft.com/en-us/research/wp-content/uploads/2009/01/pentagons.pdf) is the light version, [octagons](https://arxiv.org/abs/cs/0703084) the stronger one.
2. **Reference counting with reuse**: [Perceus](https://www.microsoft.com/en-us/research/publication/perceus-garbage-free-reference-counting-with-reuse/), from the Koka language. Drops each value at its last use and reuses its memory in place.
3. **SIMD over the outer loop**, for programs like mandelbrot where each pixel stops at a different time.
4. **Library modules that don't exist yet**: random numbers (PCG or xoshiro256**), statistics (Welford's running variance, Neumaier summation), FFT, primes (Miller-Rabin), small matrices.
5. **Text to float**: Eisel-Lemire, as in [fast_float](https://github.com/fastfloat/fast_float). Native uses the C library's `strtod` today.
