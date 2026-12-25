#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static void fft(double *re, double *im, const double *cs, const double *sn, long n, double way){
  for (long i = 1, j = 0; i < n; i++) { long bit = n / 2; while (j & bit) { j ^= bit; bit /= 2; } j ^= bit; if (i < j) { double a = re[i]; re[i] = re[j]; re[j] = a; a = im[i]; im[i] = im[j]; im[j] = a; } }
  for (long size = 2; size <= n; size *= 2) { long half = size / 2, step = n / size;
    for (long at = 0; at < n; at += size) for (long k = 0; k < half; k++) { double c = cs[k * step], s = sn[k * step] * way; long p = at + k, q = p + half; double x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c; re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y; } }
}
int main(void){
  long n = 262144, s = 7; double *re = malloc(n * 8), *im = calloc(n, 8), *cs = malloc(n * 4), *sn = malloc(n * 4);
  for (long i = 0; i < n; i++) { s = s * 16807 % 2147483647; re[i] = (s % 1000) / 1000.0; } for (long i = 0; i < n / 2; i++) { double a = -2.0 * M_PI * i / n; cs[i] = cos(a); sn[i] = sin(a); }
  for (int r = 0; r < 5; r++) { fft(re, im, cs, sn, n, 1); fft(re, im, cs, sn, n, -1); for (long i = 0; i < n; i++) { re[i] /= n; im[i] /= n; } }
  double sum = 0; for (long i = 0; i < n; i++) sum += re[i]; printf("%ld\n", lround(sum * 1000)); return 0;
}
