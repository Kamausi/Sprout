#include <stdio.h>
#include <string.h>
static long tries;
static int fill(long *cells, long *rows, long *cols, long *boxes){ long at = -1, few = 10, free = 0;
  for (long i = 0; i < 81; i++) if (!cells[i]) { long used = rows[i / 9] | cols[i % 9] | boxes[i / 27 * 3 + i % 9 / 3], open = ~used & 1022, can = open, n = 0; while (open) { open &= open - 1; n++; } if (n < few) { few = n; at = i; free = can; if (n < 2) break; } }
  if (at < 0) return 1; tries++; long r = at / 9, c = at % 9, x = at / 27 * 3 + c / 3;
  for (long d = 1; d < 10; d++) { long bit = 1 << d; if (free & bit) { cells[at] = d; rows[r] |= bit; cols[c] |= bit; boxes[x] |= bit; if (fill(cells, rows, cols, boxes)) return 1; cells[at] = 0; rows[r] &= ~bit; cols[c] &= ~bit; boxes[x] &= ~bit; } }
  return 0; }
int main(void){ const char *p = "800000000003600000070090200050007000000045700000100030001000068008500010090000400"; long sum = 0;
  for (int q = 0; q < 300; q++) { long cells[81], rows[9] = {0}, cols[9] = {0}, boxes[9] = {0}; for (int i = 0; i < 81; i++) { long d = p[i] - 48; cells[i] = d; if (d) { long bit = 1 << d; rows[i / 9] |= bit; cols[i % 9] |= bit; boxes[i / 27 * 3 + i % 9 / 3] |= bit; } } if (fill(cells, rows, cols, boxes)) sum += cells[1] * 10 + cells[80]; }
  printf("%ld\n", sum * 1000 + tries % 1000); return 0; }
