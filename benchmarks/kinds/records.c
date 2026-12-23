#include <stdio.h>
#include <stdlib.h>
#include <math.h>
typedef struct { double x, y, vx, vy; long hits; } Body;
static void step(Body *bs, int n, double dt){
  for (int i = 0; i < n; i++) {
    Body *b = &bs[i]; b->x += b->vx * dt; b->y += b->vy * dt;
    if (b->x < 0 || b->x > 100) { b->vx = -b->vx; b->hits++; }
    if (b->y < 0 || b->y > 100) { b->vy = -b->vy; b->hits++; }
  }
}
int main(void){
  int n = 100000; Body *bs = malloc(n * sizeof *bs); long seed = 7;
  for (int i = 0; i < n; i++) {
    seed = seed * 16807 % 2147483647; double a = (seed % 1000) / 10.0 + 0.05;
    seed = seed * 16807 % 2147483647; bs[i] = (Body){a, (seed % 1000) / 10.0 + 0.05, (seed % 701) / 97.0 - 3.6, (seed % 1103) / 101.0 - 5.4, 0};
  }
  for (int r = 0; r < 200; r++) step(bs, n, 0.0517);
  long hits = 0; double sum = 0; for (int i = 0; i < n; i++) { hits += bs[i].hits; sum += bs[i].x + bs[i].y; }
  printf("%ld\n", hits * 1000 + (long)floor(sum) % 1000); return 0;
}
