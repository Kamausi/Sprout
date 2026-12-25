#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
static const uint8_t *b; static long len, at;
static long sum(void);
static long number(void){ long n = 0; while (at < len && b[at] >= '0' && b[at] <= '9') n = n * 10 + b[at++] - '0'; return n; }
static long factor(void){ if (b[at] == '(') { at++; long v = sum(); at++; return v; } return number(); }
static long term(void){ long v = factor(); while (b[at] == '*') { at++; v = v * factor() % 1000003; } return v; }
static long sum(void){ long v = term(); while (b[at] == '+' || b[at] == '-') { int plus = b[at] == '+'; at++; long w = term(); v = plus ? v + w : v - w; } return v; }
int main(void){ long lines = 200000, s = 7, total = 0; char *t = malloc(lines * 40); for (long i = 0; i < lines; i++) { s = s * 16807 % 2147483647; len += sprintf(t + len, "%ld+%ld*(%ld-%ld)-%ld;", s % 100, s % 17, s % 1000, s % 31, s % 5); } b = (uint8_t *)t;
  for (int q = 0; q < 10; q++) { at = 0; while (at < len) { total = (total + sum()) % 1000000007; at++; } } printf("%ld\n", total); return 0; }
