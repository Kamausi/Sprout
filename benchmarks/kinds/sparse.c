#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static void times(const long *starts, const long *cols, const double *vals, const double *x, double *out, long n){ for (long r = 0; r < n; r++) { double sum = 0; for (long k = starts[r]; k < starts[r + 1]; k++) sum += vals[k] * x[cols[k]]; out[r] = sum; } }
int main(void){ long n = 200000, each = 20, s = 7, m = 0, *starts = malloc((n + 1) * 8), *cols = malloc(n * each * 8); double *vals = malloc(n * each * 8), *x = malloc(n * 8), *y = calloc(n, 8), sum = 0; starts[0] = 0;
  for (long r = 0; r < n; r++) { x[r] = 1; for (long k = 0; k < each; k++) { s = s * 16807 % 2147483647; cols[m] = s % n; vals[m++] = (s % 100) / 1000.0; } starts[r + 1] = m; }
  for (int q = 0; q < 10; q++) { times(starts, cols, vals, x, y, n); double *t = x; x = y; y = t; } for (long i = 0; i < n; i++) sum += x[i]; printf("%ld\n", lround(sum * 1000)); return 0; }
