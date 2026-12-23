#include <stdio.h>
#include <stdlib.h>
static long *hk, *hv; static long len, cap;
static void swap(long i, long j){ long a = hk[i]; hk[i] = hk[j]; hk[j] = a; a = hv[i]; hv[i] = hv[j]; hv[j] = a; }
static void put(long k, long v){
  if (len == cap) { cap = cap ? cap * 2 : 64; hk = realloc(hk, cap * sizeof *hk); hv = realloc(hv, cap * sizeof *hv); }
  long i = len++; hk[i] = k; hv[i] = v;
  while (i > 0) { long up = (i - 1) / 2; if (hk[up] <= hk[i]) break; swap(i, up); i = up; }
}
static void take(void){
  long n = --len; if (n == 0) return; hk[0] = hk[n]; hv[0] = hv[n];
  for (long i = 0;;) { long c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && hk[c + 1] < hk[c]) c++; if (hk[i] <= hk[c]) break; swap(i, c); i = c; }
}
int main(void){
  int w = 700; long s = 7, t = 0, *cost = malloc(w * w * sizeof *cost), *dist = malloc(w * w * sizeof *dist);
  for (int i = 0; i < w * w; i++) { s = s * 16807 % 2147483647; cost[i] = s % 9 + 1; dist[i] = 1000000000; }
  dist[0] = 0; put(0, 0);
  while (len > 0) {
    long d = hk[0], at = hv[0]; take(); if (d > dist[at]) continue;
    long x = at % w;
    for (int dir = 0; dir < 4; dir++) {
      long to = dir == 0 ? at - w : dir == 1 ? at + w : dir == 2 ? (x > 0 ? at - 1 : -1) : (x < w - 1 ? at + 1 : -1);
      if (to >= 0 && to < w * w) { long nd = d + cost[to]; if (nd < dist[to]) { dist[to] = nd; put(nd, to); } }
    }
  }
  for (int i = 0; i < w * w; i++) t = (t + dist[i]) % 1000000007;
  printf("%ld\n", t); return 0;
}
