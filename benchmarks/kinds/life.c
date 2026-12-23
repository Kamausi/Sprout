#include <stdio.h>
#include <stdlib.h>
static void step(const long *a, long *b, int w, int h){
  for (int y = 0; y < h; y++) {
    int up = (y == 0 ? h - 1 : y - 1) * w, row = y * w, down = (y == h - 1 ? 0 : y + 1) * w;
    for (int x = 0; x < w; x++) {
      int l = x == 0 ? w - 1 : x - 1, r = x == w - 1 ? 0 : x + 1;
      long n = a[up + l] + a[up + x] + a[up + r] + a[row + l] + a[row + r] + a[down + l] + a[down + x] + a[down + r];
      b[row + x] = n == 3 || (n == 2 && a[row + x] == 1);
    }
  }
}
int main(void){
  int w = 512, h = 512; long *a = malloc(w * h * sizeof *a), *b = calloc(w * h, sizeof *b), seed = 7, alive = 0;
  for (int i = 0; i < w * h; i++) { seed = seed * 16807 % 2147483647; a[i] = seed % 3 == 0; }
  for (int r = 0; r < 100; r++) { step(a, b, w, h); long *t = a; a = b; b = t; }
  for (int i = 0; i < w * h; i++) alive += a[i];
  printf("%ld\n", alive); return 0;
}
