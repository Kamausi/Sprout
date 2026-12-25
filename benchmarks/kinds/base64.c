#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
static const char *L = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static uint8_t back[256];
static uint8_t *encode(const uint8_t *b, long n, long *m){ *m = (n + 2) / 3 * 4; uint8_t *out = calloc(*m, 1); long o = 0; for (long i = 0; i + 2 < n; i += 3, o += 4) { uint32_t v = b[i] << 16 | b[i + 1] << 8 | b[i + 2]; out[o] = L[v >> 18]; out[o + 1] = L[v >> 12 & 63]; out[o + 2] = L[v >> 6 & 63]; out[o + 3] = L[v & 63]; } return out; }
static uint8_t *decode(const uint8_t *b, long n, long *m){ *m = n / 4 * 3; uint8_t *out = calloc(*m, 1); long o = 0; for (long i = 0; i + 3 < n; i += 4, o += 3) { uint32_t v = back[b[i]] << 18 | back[b[i + 1]] << 12 | back[b[i + 2]] << 6 | back[b[i + 3]]; out[o] = v >> 16; out[o + 1] = v >> 8; out[o + 2] = v; } return out; }
int main(void){
  for (int i = 0; i < 64; i++) back[(uint8_t)L[i]] = i;
  long n = 1500000, s = 7, sum = 0; uint8_t *b = malloc(n); for (long i = 0; i < n; i++) { s = s * 16807 % 2147483647; b[i] = s % 256; }
  for (int r = 0; r < 40; r++) { long m, k; uint8_t *e = encode(b, n, &m), *d = decode(e, m, &k); free(b); free(e); b = d; n = k; sum += b[r]; }
  for (long i = 0; i < n; i++) sum += b[i]; printf("%ld\n", sum); return 0;
}
