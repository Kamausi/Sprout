#include <stdio.h>
#include <stdlib.h>
int main(void){ long room = 100000, s = 7, *best = calloc(room + 1, 8);
  for (int t = 0; t < 400; t++) { s = s * 16807 % 2147483647; long w = 100 + s % 900; s = s * 16807 % 2147483647; long v = 1 + s % 1000; for (long j = room; j >= w; j--) { long x = best[j - w] + v; if (x > best[j]) best[j] = x; } }
  printf("%ld\n", best[room]); return 0; }
