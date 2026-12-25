#include <stdio.h>
#include <stdlib.h>
int main(void){ long cap = 16, len = 1, *d = malloc(cap * 8), sum = 0; d[0] = 1;
  for (long f = 2; f <= 8000; f++) { long carry = 0; for (long i = 0; i < len; i++) { long t = d[i] * f + carry; d[i] = t % 1000000000; carry = t / 1000000000; } while (carry) { if (len == cap) d = realloc(d, (cap *= 2) * 8); d[len++] = carry % 1000000000; carry /= 1000000000; } }
  for (long i = 0; i < len; i++) for (long y = d[i]; y; y /= 10) sum += y % 10; printf("%ld\n", sum * 10000 + len); return 0; }
