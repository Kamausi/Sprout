#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static inline double cell(long i, long j){ return 1.0 / ((i + j) * (i + j + 1) / 2 + i + 1); }
static void times(const double *v, double *out, long n, int turned){ for (long i = 0; i < n; i++) { double sum = 0; if (turned) for (long j = 0; j < n; j++) sum += cell(j, i) * v[j]; else for (long j = 0; j < n; j++) sum += cell(i, j) * v[j]; out[i] = sum; } }
int main(void){ long n = 2000; double *u = malloc(n * 8), *v = calloc(n, 8), *t = calloc(n, 8), a = 0, b = 0; for (long i = 0; i < n; i++) u[i] = 1;
  for (int q = 0; q < 5; q++) { times(u, t, n, 0); times(t, v, n, 1); times(v, t, n, 0); times(t, u, n, 1); } for (long i = 0; i < n; i++) { a += u[i] * v[i]; b += v[i] * v[i]; } printf("%ld\n", lround(sqrt(a / b) * 1e9)); return 0; }
