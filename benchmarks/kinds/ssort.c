#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static int cmp(const void *a, const void *b){ return strcmp(*(char *const *)a, *(char *const *)b); }
int main(void){
  int n = 300000; char **xs = malloc(n * sizeof *xs); long s = 7, t = 0;
  for (int i = 0; i < n; i++) { s = s * 16807 % 2147483647; char b[32]; snprintf(b, sizeof b, "k%ld-%d", s % 1000000, i % 10); xs[i] = strdup(b); }
  qsort(xs, n, sizeof *xs, cmp);
  for (int i = 0; i < n; i += 100) { char d[3] = {xs[i][1], xs[i][2], 0}; char *e; long v = strtol(d, &e, 10); if (*e) v = 0; t = (t * 31 + v + (long)strlen(xs[i])) % 1000000007; }
  printf("%ld\n", t); return 0;
}
