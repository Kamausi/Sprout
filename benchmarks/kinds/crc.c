#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
static uint32_t t[256];
static uint32_t crc(const uint8_t *b, long n){ uint32_t c = ~0u; for (long i = 0; i < n; i++) c = t[(c ^ b[i]) & 255] ^ c >> 8; return ~c; }
int main(void){
  for (uint32_t n = 0; n < 256; n++) { uint32_t c = n; for (int k = 0; k < 8; k++) c = c & 1 ? c >> 1 ^ 0xEDB88320u : c >> 1; t[n] = c; }
  long n = 1000000, s = 7; uint8_t *b = malloc(n); for (long i = 0; i < n; i++) { s = s * 16807 % 2147483647; b[i] = s & 255; }
  uint32_t x = 0; for (int r = 0; r < 100; r++) { b[r] = r; x ^= crc(b, n); }
  printf("%d\n", (int32_t)x); return 0;
}
