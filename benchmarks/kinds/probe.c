#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
static long *keys, *counts, mask;
static long place(long key){ long at = (int32_t)(key * 40503) >> 4 & mask; while (keys[at] && keys[at] != key) at = at + 1 & mask; return at; }
int main(void){ long room = 1048576, s = 7, sum = 0; mask = room - 1; keys = calloc(room, 8); counts = calloc(room, 8);
  for (long i = 0; i < 4000000; i++) { s = s * 16807 % 2147483647; long key = s % 600000 + 1, at = place(key); keys[at] = key; counts[at]++; }
  for (long key = 1; key <= 600000; key++) sum += counts[place(key)] * (key % 7); printf("%ld\n", sum); return 0; }
