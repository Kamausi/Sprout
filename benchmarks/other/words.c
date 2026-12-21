// Word frequencies with an open-addressing hash table (C has no map type of its own).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static const char *V[] = {"time","person","year","way","day","thing","man","world","life","hand","part","child","eye","woman","place","work","week","case","point","government","company","number","group","problem","fact"};
typedef struct { char *k; long v; } E;
static E *T; static long cap = 1 << 16, used = 0;
static unsigned long h(const char *s) { unsigned long x = 1469598103934665603UL; while (*s) { x ^= (unsigned char)*s++; x *= 1099511628211UL; } return x; }
static void grow(void);
static void inc(const char *k) {
  if (used * 2 >= cap) grow();
  unsigned long i = h(k) & (cap - 1);
  while (T[i].k) { if (!strcmp(T[i].k, k)) { T[i].v++; return; } i = (i + 1) & (cap - 1); }
  T[i].k = strdup(k); T[i].v = 1; used++;
}
static void grow(void) { E *o = T; long oc = cap; cap *= 2; T = calloc(cap, sizeof(E)); used = 0;
  for (long i = 0; i < oc; i++) if (o[i].k) { unsigned long j = h(o[i].k) & (cap - 1); while (T[j].k) j = (j + 1) & (cap - 1); T[j] = o[i]; used++; } free(o); }
int main(void) {
  T = calloc(cap, sizeof(E)); long nv = sizeof V / sizeof *V, seed = 7; char buf[64];
  for (long i = 0; i < 2000000; i++) { seed = (seed * 16807) % 2147483647; snprintf(buf, sizeof buf, "%s%ld", V[seed % nv], seed % 97); inc(buf); }
  long best = 0; for (long i = 0; i < cap; i++) if (T[i].k && T[i].v > best) best = T[i].v;
  printf("%ld\n", used * 100000 + best); return 0;
}
