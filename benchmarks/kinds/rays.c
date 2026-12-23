#include <stdio.h>
#include <math.h>
typedef struct { double x, y, z; } V;
static V add(V a, V b){ return (V){a.x + b.x, a.y + b.y, a.z + b.z}; }
static V sub(V a, V b){ return (V){a.x - b.x, a.y - b.y, a.z - b.z}; }
static V mul(V a, double k){ return (V){a.x * k, a.y * k, a.z * k}; }
static double dot(V a, V b){ return a.x * b.x + a.y * b.y + a.z * b.z; }
static V norm(V a){ return mul(a, 1.0 / sqrt(dot(a, a))); }
typedef struct { V at; double r, shine; } Ball;
static Ball balls[8]; static int nb;
static double hit(const Ball *b, V from, V dir){
  V o = sub(b->at, from); double along = dot(o, dir), d = dot(o, o) - along * along, rr = b->r * b->r;
  if (along < 0 || d > rr) return -1;
  double h = along - sqrt(rr - d); return h > 0.001 ? h : -1;
}
static double trace(V from, V dir, int depth){
  double best = 1000000; int which = -1;
  for (int i = 0; i < nb; i++) { double t = hit(&balls[i], from, dir); if (t > 0 && t < best) { best = t; which = i; } }
  if (which < 0) return 0.5 + 0.5 * dir.y;
  Ball *b = &balls[which]; V p = add(from, mul(dir, best)), n = norm(sub(p, b->at)), light = norm((V){1, 1, -1});
  double c = fmax(0, dot(n, light)) * (1 - b->shine);
  if (depth > 0 && b->shine > 0) { V r = sub(dir, mul(n, 2 * dot(dir, n))); c += b->shine * trace(p, r, depth - 1); }
  return c;
}
int main(void){
  int w = 700; for (int i = 0; i < 8; i++) balls[nb++] = (Ball){{i % 3 * 2.0 - 2, i / 3 * 2.0 - 2, 5.0 + i % 2}, 0.9, i % 4 * 0.25};
  double sum = 0;
  for (int y = 0; y < w; y++) for (int x = 0; x < w; x++) sum += trace((V){0, 0, -1}, norm((V){(double)x / w - 0.5, 0.5 - (double)y / w, 0.7}), 3);
  printf("%ld\n", (long)floor(sum * 1000)); return 0;
}
