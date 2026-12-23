#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static int cmp(const void *a, const void *b){ double x = *(const double *)a, y = *(const double *)b; return (x > y) - (x < y); }
int main(void){
  int n = 2000000; double *xs = malloc(n * sizeof *xs), t = 0; long s = 7;
  for (int i = 0; i < n; i++) { s = s * 16807 % 2147483647; xs[i] = s / 1000.0 - 1000000.0; }
  qsort(xs, n, sizeof *xs, cmp);
  for (int i = 0; i < n; i++) if (i % 1000 == 0) t += xs[i] * (i % 7 + 1);
  printf("%ld\n", (long)floor(t)); return 0;
}
