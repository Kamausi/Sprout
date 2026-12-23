#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct { char *key; long v; } Slot;
static Slot *tab; static size_t cap = 1024, used;
static unsigned long hash(const char *s, size_t n){ unsigned long h = 14695981039346656037ul; for (size_t i = 0; i < n; i++) h = (h ^ (unsigned char)s[i]) * 1099511628211ul; return h; }
static Slot *find(const char *s, size_t n){ for (size_t i = hash(s, n) & (cap - 1);; i = (i + 1) & (cap - 1)) { Slot *e = &tab[i]; if (!e->key || (strlen(e->key) == n && !memcmp(e->key, s, n))) return e; } }
static void grow(void){ Slot *old = tab; size_t oc = cap; cap *= 2; tab = calloc(cap, sizeof *tab); for (size_t i = 0; i < oc; i++) if (old[i].key) *find(old[i].key, strlen(old[i].key)) = old[i]; free(old); }
int main(void){
  int rows = 300000; size_t room = 1 << 20, n = 0; char *text = malloc(room); long s = 7;
  for (int i = 0; i < rows; i++) {
    s = s * 16807 % 2147483647; if (room - n < 100) text = realloc(text, room *= 2);
    n += sprintf(text + n, "%sitem%ld,%ld,%d,note %d", i ? "\n" : "", s % 500, s % 1000, i, i % 13);
  }
  tab = calloc(cap, sizeof *tab); long total = 0, best = 0;
  for (char *line = text, *next; line; line = next) {
    next = strchr(line, '\n'); if (next) *next++ = 0;
    char *f1 = strchr(line, ','); size_t len = f1 - line; long v = strtol(f1 + 1, &f1, 10); total += strtol(f1 + 1, NULL, 10) % 10;
    if (used * 2 >= cap) grow();
    Slot *e = find(line, len); if (!e->key) { e->key = malloc(len + 1); memcpy(e->key, line, len); e->key[len] = 0; used++; } e->v += v;
  }
  for (size_t i = 0; i < cap; i++) if (tab[i].key && tab[i].v > best) best = tab[i].v;
  printf("%ld\n", total * 1000 + best % 1000 + (long)used); return 0;
}
