#include <stdio.h>
#include <stdbool.h>
static bool next(long *p, long n){ long i = n - 2; while (i >= 0 && p[i] >= p[i + 1]) i--; if (i < 0) return false; long j = n - 1; while (p[j] <= p[i]) j--; long t = p[i]; p[i] = p[j]; p[j] = t; for (long lo = i + 1, hi = n - 1; lo < hi; lo++, hi--) { long u = p[lo]; p[lo] = p[hi]; p[hi] = u; } return true; }
int main(void){ long n = 10, p[10], best = 0; for (long i = 0; i < n; i++) p[i] = i; do { long sum = 0; for (long i = 0; i < n; i++) sum += p[i] * i * (i % 3 + 1); if (sum > best) best = sum; } while (next(p, n)); printf("%ld\n", best); return 0; }
