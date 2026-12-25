#include <stdio.h>
#include <stdlib.h>
int main(void){ long n = 500, s = 7, sum = 0, *d = malloc(n * n * 8); for (long i = 0; i < n * n; i++) { s = s * 16807 % 2147483647; d[i] = s % 5 == 0 ? 1 + s % 1000 : 1000000; } for (long i = 0; i < n; i++) d[i * n + i] = 0;
  for (long k = 0; k < n; k++) for (long i = 0; i < n; i++) { long a = d[i * n + k]; for (long j = 0; j < n; j++) { long x = a + d[k * n + j]; if (x < d[i * n + j]) d[i * n + j] = x; } }
  for (long i = 0; i < n * n; i++) sum += d[i]; printf("%ld\n", sum); return 0; }
