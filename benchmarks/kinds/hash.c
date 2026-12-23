#include <stdio.h>
#include <stdint.h>
#include <math.h>
static uint32_t turn(uint32_t x, int k){ return x >> k | x << (32 - k); }
int main(void){
  uint32_t k[64], w[64], h[8] = {1779033703, 3144134277u, 1013904242, 2773480762u, 1359893119, 2600822924u, 528734635, 1541459225}; int nk = 0;
  for (int p = 2; nk < 64; p++) { int prime = 1; for (int d = 2; d * d <= p; d++) if (p % d == 0) { prime = 0; break; } if (prime) { double r = pow(p, 1.0 / 3.0); k[nk++] = (uint32_t)floor((r - floor(r)) * 4294967296.0); } }
  long s = 7;
  for (int b = 0; b < 125000; b++) {
    for (int i = 0; i < 16; i++) { s = s * 16807 % 2147483647; w[i] = s; }
    for (int i = 16; i < 64; i++) { uint32_t x = w[i - 15], y = w[i - 2]; w[i] = w[i - 16] + (turn(x, 7) ^ turn(x, 18) ^ x >> 3) + w[i - 7] + (turn(y, 17) ^ turn(y, 19) ^ y >> 10); }
    uint32_t a = h[0], bb = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; i++) {
      uint32_t t1 = hh + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i], s0 = turn(a, 2) ^ turn(a, 13) ^ turn(a, 22), maj = (a & bb) ^ (a & c) ^ (bb & c);
      hh = g; g = f; f = e; e = d + t1; d = c; c = bb; bb = a; a = t1 + s0 + maj;
    }
    h[0] += a; h[1] += bb; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  printf("%ld\n", (long)(h[0] & 65535) * 65536 + (h[7] & 65535)); return 0;
}
