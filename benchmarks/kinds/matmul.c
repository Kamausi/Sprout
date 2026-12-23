#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static double *make(int n, long k){ double *a = malloc(n * n * sizeof *a); for (long i = 0; i < n * n; i++) a[i] = (i * k + 1) % 97 / 7.0; return a; }
static double *mul(const double *a, const double *b, int n){
  double *c = calloc(n * n, sizeof *c);
  for (int i = 0; i < n; i++) for (int k = 0; k < n; k++) { double x = a[i * n + k]; for (int j = 0; j < n; j++) c[i * n + j] += x * b[k * n + j]; }
  return c;
}
int main(void){ int n = 500; double *c = mul(make(n, 3), make(n, 5), n), t = 0; for (int i = 0; i < n * n; i++) t += c[i]; printf("%ld\n", (long)floor(t)); return 0; }
