#include <stdio.h>
#include <stdlib.h>
static int cmp(const void *x, const void *y) { long a = *(const long *)x, b = *(const long *)y; return (a > b) - (a < b); }
int main(void) {
  long n = 3000000, *a = malloc(n * sizeof(long)), seed = 42;
  for (long i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; a[i] = seed; }
  qsort(a, n, sizeof *a, cmp);
  long check = 0;
  for (long i = 0; i < n; i++) if (i % 1000 == 0) check = (check + a[i]) % 1000000007;
  for (long i = 1; i < n; i++) if (a[i - 1] > a[i]) return 1;
  printf("%ld\n", check); return 0;
}
