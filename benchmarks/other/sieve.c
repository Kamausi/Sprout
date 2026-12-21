#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
int main(void) {
  long n = 20000000; bool *f = malloc(n + 1); for (long i = 0; i <= n; i++) f[i] = true;
  long count = 0;
  for (long i = 2; i <= n; i++) if (f[i]) { count++; for (long j = i * i; j <= n; j += i) f[j] = false; }
  printf("%ld\n", count); return 0;
}
