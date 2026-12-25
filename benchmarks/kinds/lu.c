#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static double solve(double *a, double *b, long n){
  for (long c = 0; c < n; c++) { long top = c; for (long r = c + 1; r < n; r++) if (fabs(a[r * n + c]) > fabs(a[top * n + c])) top = r;
    if (top != c) { for (long k = 0; k < n; k++) { double t = a[c * n + k]; a[c * n + k] = a[top * n + k]; a[top * n + k] = t; } double t = b[c]; b[c] = b[top]; b[top] = t; }
    for (long r = c + 1; r < n; r++) { double f = a[r * n + c] / a[c * n + c]; for (long k = c; k < n; k++) a[r * n + k] -= f * a[c * n + k]; b[r] -= f * b[c]; } }
  double sum = 0; for (long r = n - 1; r >= 0; r--) { double x = b[r]; for (long k = r + 1; k < n; k++) x -= a[r * n + k] * b[k]; b[r] = x / a[r * n + r]; sum += b[r]; } return sum;
}
int main(void){ long n = 500, s = 7; double total = 0, *a = malloc(n * n * 8), *b = malloc(n * 8);
  for (int q = 0; q < 4; q++) { for (long i = 0; i < n * n; i++) { s = s * 16807 % 2147483647; a[i] = (s % 2000 - 1000) / 100.0; } for (long i = 0; i < n; i++) { s = s * 16807 % 2147483647; b[i] = (s % 2000 - 1000) / 100.0; } total += solve(a, b, n); }
  printf("%ld\n", lround(total * 1000)); return 0; }
