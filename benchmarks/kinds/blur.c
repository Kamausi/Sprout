#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static void across(const double *a, double *b, long w, long h){ for (long y = 0; y < h; y++) for (long x = 2; x < w - 2; x++) { long i = y * w + x; b[i] = a[i - 2] * 0.0625 + a[i - 1] * 0.25 + a[i] * 0.375 + a[i + 1] * 0.25 + a[i + 2] * 0.0625; } }
static void down(const double *a, double *b, long w, long h){ for (long y = 2; y < h - 2; y++) for (long x = 0; x < w; x++) { long i = y * w + x; b[i] = a[i - 2 * w] * 0.0625 + a[i - w] * 0.25 + a[i] * 0.375 + a[i + w] * 0.25 + a[i + 2 * w] * 0.0625; } }
int main(void){ long w = 1000, h = 1000, s = 7; double *a = malloc(w * h * 8), *b = calloc(w * h, 8), sum = 0; for (long i = 0; i < w * h; i++) { s = s * 16807 % 2147483647; a[i] = s % 256; }
  for (int r = 0; r < 10; r++) { across(a, b, w, h); down(b, a, w, h); } for (long i = 0; i < w * h; i++) sum += a[i]; printf("%ld\n", lround(sum)); return 0; }
