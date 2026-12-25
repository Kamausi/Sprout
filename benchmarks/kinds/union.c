#include <stdio.h>
#include <stdlib.h>
static long *up, *size;
static long root(long x){ while (up[x] != x) { up[x] = up[up[x]]; x = up[x]; } return x; }
int main(void){ long n = 1000000, groups = n, s = 7; up = malloc(n * 8); size = malloc(n * 8); for (long i = 0; i < n; i++) { up[i] = i; size[i] = 1; }
  for (long b = 0; b < 2000000; b++) { s = s * 16807 % 2147483647; long a = root(s % n); s = s * 16807 % 2147483647; long c = root(s % n); if (a != c) { if (size[a] < size[c]) { up[a] = c; size[c] += size[a]; } else { up[c] = a; size[a] += size[c]; } groups--; } }
  printf("%ld\n", groups); return 0; }
