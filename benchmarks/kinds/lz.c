#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
static long pack(const uint8_t *b, long n, int32_t *out){ static long heads[65536]; for (int i = 0; i < 65536; i++) heads[i] = -1; long m = 0, i = 0;
  while (i < n) { long best = 0; if (i + 3 < n) { long h = (b[i] * 2654435 + b[i + 1] * 40503 + b[i + 2] * 257) >> 6 & 65535, at = heads[h]; heads[h] = i; if (at >= 0) { while (i + best < n && best < 255 && b[at + best] == b[i + best]) best++; if (best >= 4) { out[m++] = 256 + best; out[m++] = i - at; } } } if (best < 4) out[m++] = b[i++]; else i += best; } return m; }
static void unpack(const int32_t *p, long m, uint8_t *out){ long o = 0, i = 0; while (i < m) { long x = p[i]; if (x < 256) { out[o++] = x; i++; } else { long back = p[i + 1]; for (long k = 0; k < x - 256; k++) out[o + k] = out[o + k - back]; o += x - 256; i += 2; } } }
int main(void){ long n = 2000000, s = 7, sum = 0; uint8_t *b = malloc(n), *u = malloc(n); int32_t *p = malloc(n * 8); for (long i = 0; i < n; i++) { s = s * 16807 % 2147483647; b[i] = i > 1000 && s % 16 ? b[i - 1 - s % 3 * 300] : s % 251; }
  for (int r = 0; r < 8; r++) { b[r] = r; long m = pack(b, n, p); unpack(p, m, u); sum += m + u[n - 1 - r]; } printf("%ld\n", sum); return 0; }
