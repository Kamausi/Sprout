#include <stdio.h>
#include <stdlib.h>
typedef struct { long key, at; double weight; } Item;
int main(void){ long n = 600000, s = 7, sum = 0; Item *a = malloc(n * sizeof(Item)), *b = malloc(n * sizeof(Item)); for (long i = 0; i < n; i++) { s = s * 16807 % 2147483647; a[i] = (Item){s % 100000, i, s % 10}; }
  for (long width = 1; width < n; width *= 2) { for (long lo = 0; lo < n; lo += 2 * width) { long mid = lo + width < n ? lo + width : n, hi = lo + 2 * width < n ? lo + 2 * width : n, i = lo, j = mid; for (long k = lo; k < hi; k++) if (i < mid && (j >= hi || a[i].key <= a[j].key)) b[k] = a[i++]; else b[k] = a[j++]; } Item *t = a; a = b; b = t; }
  for (long i = 0; i < n; i++) sum = (sum * 31 + a[i].at) % 1000003; printf("%ld\n", sum); return 0; }
