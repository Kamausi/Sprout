#include <stdio.h>
int main(void){
  enum { n = 10 }; long p[n], q[n], count[n], most = 0, check = 0, r = n, round = 0;
  for (int i = 0; i < n; i++) p[i] = i;
  for (;;) {
    while (r != 1) { count[r - 1] = r; r--; }
    for (int i = 0; i < n; i++) q[i] = p[i];
    long flips = 0;
    for (long k; (k = q[0]) != 0; flips++) for (long i = 0, j = k; i < j; i++, j--) { long t = q[i]; q[i] = q[j]; q[j] = t; }
    if (flips > most) most = flips;
    check += round % 2 == 0 ? flips : -flips;
    for (;;) {
      if (r == n) { printf("%ld\n", check * 100 + most); return 0; }
      long first = p[0]; for (int i = 0; i < r; i++) p[i] = p[i + 1];
      p[r] = first; if (--count[r] > 0) break; r++;
    }
    round++;
  }
}
