#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
typedef struct { const char *key; long count; } E;
int main(void){ long n = 1000000, k = 8, s = 7, room = 1 << 18, live = 0, best = 0; char *dna = malloc(n + 1); for (long i = 0; i < n; i++) { s = s * 16807 % 2147483647; dna[i] = "ACGT"[s % 1000 * (s % 997) % 4]; }
  E *t = calloc(room, sizeof(E));
  for (long i = 0; i + k <= n; i++) { uint64_t h = 1469598103934665603u; for (long j = 0; j < k; j++) h = (h ^ (uint8_t)dna[i + j]) * 1099511628211u; long at = h & (room - 1); while (t[at].key && memcmp(t[at].key, dna + i, k)) at = at + 1 & (room - 1); if (!t[at].key) { t[at].key = dna + i; live++; } t[at].count++; }
  for (long i = 0; i < room; i++) if (t[i].count > best) best = t[i].count; printf("%ld\n", best * 100000 + live); return 0; }
