#include <stdio.h>
#include <stdbool.h>
static bool cols[11], up[22], down[23];
static long place(int row, int n){
  if (row == n) return 1;
  long ways = 0;
  for (int c = 0; c < n; c++) if (!cols[c] && !up[row + c] && !down[row - c + n]) {
    cols[c] = up[row + c] = down[row - c + n] = true; ways += place(row + 1, n); cols[c] = up[row + c] = down[row - c + n] = false;
  }
  return ways;
}
int main(void){ printf("%ld\n", place(0, 11)); return 0; }
