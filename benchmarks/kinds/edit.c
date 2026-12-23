#include <stdio.h>
#include <stdlib.h>
static long *word(int n, long s){ long *a = malloc(n * sizeof *a); for (int i = 0; i < n; i++) { s = s * 16807 % 2147483647; a[i] = s % 4; } return a; }
static long min(long a, long b){ return a < b ? a : b; }
static long distance(const long *a, int n, const long *b, int m){
  long *prev = malloc((m + 1) * sizeof *prev), *cur = calloc(m + 1, sizeof *cur);
  for (int j = 0; j <= m; j++) prev[j] = j;
  for (int i = 0; i < n; i++) {
    cur[0] = i + 1;
    for (int j = 0; j < m; j++) cur[j + 1] = min(min(prev[j + 1] + 1, cur[j] + 1), prev[j] + (a[i] != b[j]));
    long *t = prev; prev = cur; cur = t;
  }
  return prev[m];
}
int main(void){ int n = 6000; printf("%ld\n", distance(word(n, 7), n, word(n, 11), n)); return 0; }
